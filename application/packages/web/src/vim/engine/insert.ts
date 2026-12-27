import { nothingIn } from './put';
import { savedLines } from './lineChanges';
import { EditorSelection } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { EditRecord, InsertSessionState, MarkPos, VimHostCallbacks, VisualSize } from './types';
import { FILLED_BY_VIM, RegisterBank } from './registers';
import {
  historyMeta,
  insertLike,
  vimStateEffect,
  vimStateField,
  vimTransactionAnnotation,
  type VimEngineState,
} from './state';
import { charEndAt, colFromDisplayCol, displayColOf, prevCharPos } from './unicode';
import { writesItsName } from './keyNames';
import { isPrintableKey, literalKeys } from './keyNotation';
import { desiredColumn, sameColumn } from './motions';
import { leadingWhitespace, lineIndentCols, makeIndent } from './formatters';
import { insertEdit, insertionRecord, moveInInsert, newInsertSession, recorded, resumeInsertion, stopOf, untouchedIndent } from './insertSession';
import { deleteBefore, deletesBefore, insertBreak, insertLiteralText, insertRegister, insertTab, MOST_TOGETHER, shiftIndent, typesKeys, type RegisterWay } from './insertText';
import { leaveTo } from './insertExit';
import { fillBlock } from './visualBlock';
import { scrollFrom } from './viewport';
import { placeAt } from './marks';
import { TOGETHER } from './wrapTyped';
import { charBeside, Walk } from './textWalk';
import { spell } from './literalKey';
import { crossesLines, hasBackspaceMode } from './options';

export type InsertEntryKind = 'i' | 'a' | 'I' | 'gI' | 'A' | 'o' | 'O' | 'R' | 'gi' | 'gR';

/** The insertion that i_CTRL-O left for one command. */
const outerOf = ({ insertSession }: VimEngineState) => (insertSession?.oneShotNormal ? insertSession : undefined);

/** Enter Insert or Replace mode by one of the keys above. `goesBack`: leaving it ends in the insertion that i_CTRL-O left, not in normal mode. */
export function enterInsertMode(
  view: EditorView,
  vim: VimEngineState,
  kind: InsertEntryKind,
  count: number,
  originKeys: string[],
  goesBack = false,
): void {
  const doc = view.state.doc;
  const head = view.state.selection.main.head;
  const line = doc.lineAt(head);
  const rel = head - line.from;
  const desiredCol = desiredColumn(view.state, head);
  const opened = kind === 'o' || kind === 'O';
  let insertPos = head;
  let autoIndentLine: number | null = null;
  let autoIndentUntouched = false;

  if (kind === 'a') {
    insertPos = line.length === 0 ? line.from : line.from + charEndAt(line.text, rel);
  } else if (kind === 'I') {
    insertPos = line.from + leadingWhitespace(line.text).length;
  } else if (kind === 'gI') {
    insertPos = line.from;
  } else if (kind === 'A') {
    insertPos = line.to;
  } else if (kind === 'gi') {
    const caretMark = vim.marks['^'];
    insertPos = caretMark ? Math.max(0, Math.min(caretMark.pos, doc.length)) : head;
  } else if (opened) {
    const indent = vim.options.autoindent ? makeIndent(lineIndentCols(line.text, vim.options.tabstop), vim.options) : '';
    const changePos = kind === 'o' ? line.to : line.from;
    const textToInsert = kind === 'o' ? '\n' + indent : indent + '\n';
    insertPos = kind === 'o' ? line.to + 1 + indent.length : line.from + indent.length;
    autoIndentLine = kind === 'o' ? line.number + 1 : line.number;
    autoIndentUntouched = vim.options.autoindent;
    const hmOpen = historyMeta(view.state, 'before', true);
    view.dispatch({
      changes: { from: changePos, to: changePos, insert: textToInsert },
      selection: EditorSelection.cursor(insertPos),
      userEvent: hmOpen.userEvent,
      annotations: [vimTransactionAnnotation.of(`open-${kind}`), savedLines.of([{ first: autoIndentLine, countA: 0, countB: 1 }]), ...hmOpen.annotations],
      effects: hmOpen.effects,
    });
  }

  const isReplace = kind === 'R' || kind === 'gR';
  const { from: lineStart } = view.state.doc.lineAt(insertPos);

  // An opened line's indent belongs to the insertion.
  const session = newInsertSession(opened ? lineStart : insertPos, {
    lineCount: view.state.doc.lines,
    repeatCount: Math.max(1, count),
    autoIndentLine,
    autoIndentUntouched,
    ...(opened ? { autoIndentCol: insertPos - lineStart } : {}),
    isReplace,
    byCells: kind === 'gR',
    originKeys,
    originCount: count > 1 ? count : null,
    ...(count > 1 ? { desiredCol } : {}),
    outer: goesBack ? outerOf(vim) : undefined,
    pendingUndoBreak: !opened,
  });

  // After o and O the caret stands there already, and the text goes on in their undo step.
  const hmEnter = opened ? { annotations: [], effects: [] } : historyMeta(view.state, 'before', false);
  view.dispatch({
    ...(opened ? {} : { selection: EditorSelection.cursor(insertPos) }),
    annotations: hmEnter.annotations,
    effects: [
      ...hmEnter.effects,
      vimStateEffect.of({
        mode: isReplace ? 'replace' : 'insert',
        desiredCol: null,
        insertSession: session,
        message: null,
      }),
    ],
  });
}

/** Attach an InsertSession when entering insert mode from `c`, `s`, `S`, `C`, or visual-block `I`/`A`/`c`. */
export function attachInsertSession(
  view: EditorView,
  insertPos: number,
  opts: {
    autoIndentLine?: number | null;
    autoIndentUntouched?: boolean;
    blockInsert?: InsertSessionState['blockInsert'];
    originKeys: string[];
    originCount: number | null;
    originRegister: string | null;
    originArea?: VisualSize;
    repeatCount?: number;
    /** The command deleted something. */
    changed: boolean;
    /** As for `enterInsertMode`. */
    goesBack: boolean;
  },
): void {
  const { changed, goesBack, ...over } = opts;
  // The text goes on in the undo step of the change that opened it, if that changed anything.
  const { autoIndentLine = null } = opts;
  const autoIndentCol = autoIndentLine ? insertPos - view.state.doc.lineAt(insertPos).from : undefined;
  const session = newInsertSession(insertPos, { ...over, autoIndentLine, autoIndentCol, outer: goesBack ? outerOf(view.state.field(vimStateField)) : undefined, pendingUndoBreak: !changed });
  view.dispatch({ effects: [vimStateEffect.of({ mode: 'insert', insertSession: session })] });
}

export interface InsertKeyOutcome {
  handled: boolean;
  /** The insertion is over. */
  left?: boolean;
  /** An error: what is left of a macro or a mapping is dropped. */
  failed?: boolean;
  openExpressionPrompt: boolean;
  /** Keys to run now, as if typed. */
  types?: readonly string[];
  /** The app is to read this register, and `typeRegister` comes after. */
  reads?: { name: string; way: RegisterWay };
}

const STAY: InsertKeyOutcome = { handled: true, openExpressionPrompt: false };

const MOVES = new Set(['<Left>', '<Right>', '<Up>', '<Down>', '<Home>', '<End>', '<C-Left>', '<C-Right>', '<C-Home>', '<C-End>', '<PageUp>', '<PageDown>']);
const LEAVES = new Set(['<Esc>', '<C-c>', '<C-[>', '<C-o>', '<C-\\>']);
const DELETE_BACK: Record<string, '<BS>' | '<C-w>' | '<C-u>'> = { '<BS>': '<BS>', '<C-h>': '<BS>', '<C-w>': '<C-w>', '<C-u>': '<C-u>' };
const isEsc = (key: string) => key === '<Esc>' || key === '<C-c>' || key === '<C-[>';
const REGISTER_WAYS: Record<string, 'literal' | 'put' | 'indent'> = { '<C-r>': 'literal', '<C-o>': 'put', '<C-p>': 'indent' };

/** What `.` does behind i_CTRL-O: the change before, but one of a selection takes as much as the one that began this insertion. */
const editBefore = (edit: EditRecord | null, { originArea }: InsertSessionState): EditRecord | null => (edit?.area && originArea ? { ...edit, area: originArea } : edit);

/** Handle a single key token while in Insert or Replace mode. */
export function handleInsertKey(
  view: EditorView,
  vim: VimEngineState,
  registers: RegisterBank,
  key: string,
  callbacks?: VimHostCallbacks,
  /** Not from the keyboard: more may stand behind it already. */
  given = false,
): InsertKeyOutcome {
  const { leaving = false, keepsUndo = false, run, ...others }: InsertSessionState = vim.insertSession!;
  // Only characters that follow each other go in as one.
  const goesOn = TOGETHER.test(key);
  const stored: InsertSessionState = goesOn ? { ...others, run } : others;
  // Any key but a move or a way out belongs to a new insertion once the caret moved, but only when it changes something.
  const session = MOVES.has(key) || LEAVES.has(key) ? stored : resumeInsertion(stored, view.state.doc, view.state.selection.main.from);
  const wait = (patch: Partial<InsertSessionState>) => {
    view.dispatch({ effects: vimStateEffect.of({ insertSession: { ...stored, ...patch } }) });
    return STAY;
  };
  // It is for the next key alone, whatever that does.
  if (keepsUndo || (run && !goesOn)) wait({});

  if (session.spelled) {
    const spelled = [...session.spelled, key];
    const came = spell(spelled);
    if (came && 'more' in came) return wait({ spelled });
    const done = { ...session, spelled: null, run: undefined };
    // A key's name replaces one character in replace mode, and <BS> gives that back; `.` types the
    // name's characters, each of which replaces one, and behind a `<C-v>` they begin a run of their own.
    if (came && 'name' in came) insertLiteralText(view, done, came.name, [...(stored.ended || spelled[0] === '<C-k>' ? [] : ['<C-v>']), ...came.name], { single: 'last' });
    // A note has no carriage return in a line: a line break comes instead.
    else if (came?.text) insertLiteralText(view, done, came.text === '\r' ? '\n' : came.text, stored.ended ? literalKeys(came.text).slice(-1) : afterCtrlV(came.text), { given, copied: true });
    else wait({ spelled: null });
    return came && 'after' in came && came.after !== undefined ? handleInsertKey(view, view.state.field(vimStateField), registers, came.after, callbacks, given) : STAY;
  }

  if (session.ctrlGWaiting) {
    const after = { ...stored, ctrlGWaiting: false };
    if (/^(?:[jk]|<(?:Up|Down|C-[jk])>)$/.test(key)) moveFromStart(view, registers, after, /^(?:j|<Down>|<C-j>)$/.test(key) ? 1 : -1);
    else if (key === 'u' && vim.undoGroupDepth > 0) view.dispatch({ effects: vimStateEffect.of({ undoGroupStarted: false, insertSession: { ...after, ...newStart(view, after) } }) });
    else wait({ ctrlGWaiting: false, ...(key === 'u' ? newStart(view, after) : key === 'U' ? { keepsUndo: true } : {}) });
    return STAY;
  }

  if (session.ctrlRWaiting) {
    if (session.ctrlRWaiting === true && key in REGISTER_WAYS) return wait({ ctrlRWaiting: REGISTER_WAYS[key] });
    const way = session.ctrlRWaiting === true ? 'typed' : session.ctrlRWaiting;
    wait({ ctrlRWaiting: false });
    if (isEsc(key)) return STAY;
    if (key === '=') return { ...STAY, openExpressionPrompt: true };
    if (key === '.' && registers.lastInsertKeys.length > 0) typeKeys(view, registers, registers.insertionKeys(1, true), callbacks);
    else if ((key === '+' || key === '*') && callbacks?.onAsyncRead) return { ...STAY, reads: { name: key, way } };
    else return { ...STAY, ...typeRegister(view, registers, key, way) };
    return STAY;
  }

  // `<C-\><C-n>` and `<C-\><C-g>` leave without the count; before other keys the first does nothing.
  if (isEsc(key) || (leaving && (key === '<C-n>' || key === '<C-g>'))) {
    exitInsertToNormal(view, vim, leaving ? { ...stored, repeatCount: 1 } : stored, registers);
    return { ...STAY, left: true };
  }
  if (key === '<C-\\>') return wait({ leaving: true });
  if (key === '<C-o>') {
    // The text typed after the command is an insertion of its own, with its own start; the lines of a block get theirs now.
    const typedTo = view.state.selection.main.head;
    const filled = fillBlock(view, vim, session, typedTo, !leaving && typedTo === view.state.doc.lineAt(typedTo).to);
    const head = filled?.caret ?? typedTo;
    const line = view.state.doc.lineAt(head);
    // After `<C-\\>` the caret may stay behind the last character.
    const atEnd = head === line.to && !leaving;
    const to = atEnd ? line.from + prevCharPos(line.text, line.length) : head;
    // The column wanted next is that of the place behind it, but not after a count.
    const desiredCol = (session.ended ? vim.desiredCol : null) ?? displayColOf(line.text, (session.repeatCount > 1 ? to : filled ? typedTo : head) - line.from, vim.options.tabstop);
    moveInInsert(view, registers, session, { head: to, desiredCol }, { mode: 'normal', oneShotLine: atEnd ? line.number : null, marks: { '^': { pos: typedTo }, ...filledMarks(filled) } }, {
      blockInsert: null,
      oneShotNormal: true,
      typed: false,
      stopPos: undefined,
      outer: undefined,
      oneShotToEnd: false,
      // `.` after it repeats the command before this insertion.
      dotBefore: session.ended ? undefined : editBefore(vim.lastEdit, session),
    });
    return STAY;
  }
  if (key === '<C-r>') return wait({ ctrlRWaiting: true });
  if (key === '<C-g>') return wait({ ctrlGWaiting: true });
  if (key === '<C-v>' || key === '<C-q>' || key === '<C-k>') return wait({ spelled: [key] });
  if (!view.state.selection.main.empty && (key === '<BS>' || key === '<C-h>' || key === '<Del>')) insertLiteralText(view, session, '', []);
  else if (DELETE_BACK[key]) {
    // What 'backspace' refuses ends no insertion and begins none.
    const { doc, selection } = view.state;
    const { from } = doc.lineAt(selection.main.head);
    if (deletesBefore(doc, vim.options, stored, selection.main.head)) {
      deleteBefore(view, vim, session, DELETE_BACK[key]);
      // What is left of an indent that came by itself still goes when nothing is typed after it.
      const now = view.state.field(vimStateField).insertSession;
      if (now && stored.autoIndentUntouched && view.state.selection.main.head > from + 1) view.dispatch({ effects: vimStateEffect.of({ insertSession: { ...now, autoIndentUntouched: true } }) });
    }
  }
  else if (key === '<Del>') {
    const { doc, selection } = view.state;
    const { head } = selection.main;
    const line = doc.lineAt(head);
    const to = head < line.to ? line.from + charEndAt(line.text, head - line.from) : hasBackspaceMode(vim.options, 'eol') ? Math.min(doc.length, head + 1) : head;
    insertEdit(view, session, { changes: to > head ? { from: head, to } : undefined, head, key, session: { replaceSnapshots: [...session.replaceSnapshots] }, ...(to > line.to ? { lines: [{ first: line.number, countA: 2, countB: 1 }] } : {}) });
  } else if (key === '<C-t>' || key === '<C-d>') shiftIndent(view, vim, session, key);
  else if (key === '<S-Tab>') shiftIndent(view, vim, session, '<C-d>');
  else if (key === '<C-a>' || key === '<C-@>') {
    if (registers.get('.') === null) {
      view.dispatch({ effects: vimStateEffect.of({ insertSession: session, message: { text: 'E29: No inserted text yet', isError: true, timestamp: Date.now() } }) });
      const out = key === '<C-a>' ? STAY : handleInsertKey(view, view.state.field(vimStateField), registers, '<Esc>', callbacks);
      return { ...out, failed: true };
    }
    typeKeys(view, registers, registers.insertionKeys(1, true), callbacks);
    if (key === '<C-@>') return handleInsertKey(view, view.state.field(vimStateField), registers, '<Esc>', callbacks);
  } else if (key === '<C-y>' || key === '<C-e>') {
    // The character above or below, at the same display column.
    const { doc, selection } = view.state;
    const { tabstop } = vim.options;
    const line = doc.lineAt(selection.main.head);
    const ch = charBeside(doc, line.number + (key === '<C-y>' ? -1 : 1), displayColOf(line.text, selection.main.head - line.from, tabstop), tabstop);
    // Right after a move vim begins what `.` keeps only behind the `<C-v>`.
    const quoted = !stored.ended && !!ch && ch.length === 1 && ch.charCodeAt(0) <= 0xff && !/^[a-z\d]$/i.test(ch);
    if (ch) insertLiteralText(view, session, ch, [...(quoted ? ['<C-v>'] : []), ...literalKeys(ch).slice(-1)], { copied: true });
  } else if (key === '<CR>') insertBreak(view, vim, session);
  else if (key === '<Tab>') insertTab(view, vim, session);
  else if (MOVES.has(key)) {
    if (moveByKey(view, vim, registers, { ...session, keepsUndo }, key, callbacks) === 'stays') return { ...STAY, failed: true };
  }
  // Insert sent as a key switches insert and replace mode, as in vim 9.2.
  else if (key === '<Insert>') {
    const isReplace = !session.isReplace;
    view.dispatch({ effects: vimStateEffect.of({ mode: isReplace ? 'replace' : 'insert', insertSession: { ...stored, isReplace, insertedKeys: [...stored.insertedKeys, key] } }) });
  } else if (isPrintableKey(key) || writesItsName(key)) {
    // An unmapped F key sent as a key (`:normal`, a mapping's right side, a macro) types its
    // name, as in vim, replacing one character in replace mode; the keyboard's stays with the browser.
    insertLiteralText(view, session, key, key, writesItsName(key) ? { single: 'last', given } : { given });
  } else {
    if (leaving) wait({});
    return { handled: false, openExpressionPrompt: false };
  }
  return STAY;
}

/** What `.` types for a character from `<C-v>`. As a digit or one of these letters it would begin a number there. */
function afterCtrlV(char: string): string[] {
  const keys = literalKeys(char);
  return keys.length === 1 && !/[\doux]/i.test(char) ? ['<C-v>', ...keys] : keys;
}

/** `<C-g>u`: the insertion begins anew at the caret for undo and the marks; `<C-w>` stops where it did. */
function newStart(view: EditorView, session: InsertSessionState): Partial<InsertSessionState> {
  const { doc, selection } = view.state;
  return { pendingUndoBreak: true, stopPos: session.stopPos ?? stopOf(session) ?? doc.lineAt(session.startPos).to, startPos: selection.main.head, startCol: undefined, run: undefined };
}

/** `<C-r>` with the name of a register. One that holds more than text gives its keys, for the engine to run; one that holds nothing fails. */
export function typeRegister(view: EditorView, registers: RegisterBank, name: string, way: RegisterWay): Pick<InsertKeyOutcome, 'types' | 'failed'> {
  const content = registers.get(name);
  const types = content && way === 'typed' ? typesKeys(content) : null;
  if (types) return { types };
  // A put begins before it looks whether the register holds anything.
  const puts = (way === 'put' || way === 'indent') && RegisterBank.isWritable(name);
  if (content || puts) insertRegister(view, content, name, way);
  return { failed: (puts || FILLED_BY_VIM.test(name)) && nothingIn(view, registers, name, content) };
}

/** Types keys that were typed before: for a count, `.` and `<C-a>`. Ends when they leave insert mode, and at an error, which drops the rest. */
export function typeKeys(view: EditorView, registers: RegisterBank, keys: readonly string[], callbacks?: VimHostCallbacks): void {
  const { insertSession } = view.state.field(vimStateField);
  if (insertSession?.run) view.dispatch({ effects: vimStateEffect.of({ insertSession: { ...insertSession, run: undefined } }) });
  for (let i = 0; i < keys.length; ) {
    const vim = view.state.field(vimStateField);
    const { insertSession: s } = vim;
    if (!insertLike(vim.mode)) return;
    let end = i;
    if (s && !s.isReplace && !s.ctrlRWaiting && !s.ctrlGWaiting && !s.spelled) while (end < Math.min(keys.length, i + MOST_TOGETHER) && TOGETHER.test(keys[end]!)) end++;
    if (end - i > 1) insertLiteralText(view, s!, keys.slice(i, end).join(''), keys.slice(i, end), { given: true });
    else {
      // The clipboard is as it was read when they were typed.
      const { reads, failed } = handleInsertKey(view, vim, registers, keys[i]!, callbacks, true);
      if (failed || (reads && typeRegister(view, registers, reads.name, reads.way).failed)) return;
      end = i + 1;
    }
    i = end;
  }
}

/** What a count before the command asks for: the keys typed are typed again, that often. */
function typeAgain(view: EditorView, registers: RegisterBank, session: InsertSessionState): void {
  const opened = /^[oO]$/.test(session.originKeys[0] ?? '');
  const keys = opened ? ['<CR>', ...session.insertedKeys] : session.insertedKeys;
  let times = Math.min(session.repeatCount, 9999) - 1;
  if (keys.length === 0) return;
  if (!view.state.field(vimStateField).options.autoindent && keys.every((k) => k === '<CR>' || isPrintableKey(k))) {
    const text = keys.map((k) => (k === '<CR>' ? '\n' : k)).join('');
    times = Math.min(times, Math.max(1, Math.floor(1_000_000 / text.length)));
    if (times > 1) insertLiteralText(view, session, text.repeat(times - 1), []);
    times = 1;
  }
  for (let left = Math.min(times, Math.ceil(50_000 / keys.length)); left > 0; left--) typeKeys(view, registers, keys);
}

/** The marks that filling a block's other lines sets. */
const filledMarks = (filled: ReturnType<typeof fillBlock>): Record<string, MarkPos> =>
  ({ ...(filled?.end != null ? { ']': { pos: filled.end } } : {}), ...(filled?.dot ? { '.': filled.dot } : {}) });

/** Ends an insertion: its count, the indent nobody typed after, the other lines of a block, the marks, and what `.` repeats. */
export function exitInsertToNormal(view: EditorView, vim: VimEngineState, session: InsertSessionState, registers: RegisterBank): void {
  const last = recorded(session);
  if (last && session.repeatCount > 1) typeAgain(view, registers, session);
  const done = (last && view.state.field(vimStateField).insertSession) || session;
  const indent = last ? untouchedIndent(view.state.doc, done) : null;
  // The column wanted stays behind that indent.
  const wanted = indent && !session.outer ? displayColOf(view.state.doc.sliceString(indent.from, indent.to), indent.to - indent.from, vim.options.tabstop) : null;
  if (indent) view.dispatch({ changes: indent, selection: EditorSelection.cursor(indent.from), annotations: [vimTransactionAnnotation.of('insert-move'), savedLines.of([])] });

  const { startPos, startCol } = (last && view.state.field(vimStateField).insertSession) || done;
  const { doc: typed, selection } = view.state;
  const line = typed.lineAt(selection.main.head);
  const rel = selection.main.head - line.from;
  const filled = fillBlock(view, vim, done, selection.main.head, true);
  // The text a block's other lines get moves neither caret nor marks.
  const { doc } = view.state;
  const head = placeAt(doc, line.number, rel);
  const began = typed.lineAt(Math.min(startPos, typed.length));
  const start = placeAt(doc, began.number, startPos - began.from);
  if (last) registers.setLastInsert(session.insertedText, session.insertedKeys);

  const meta = historyMeta(view.state, 'after', false);
  view.dispatch({
    selection: EditorSelection.cursor(filled?.caret ?? placeAt(doc, line.number, prevCharPos(line.text, rel))),
    annotations: meta.annotations,
    effects: [
      ...meta.effects,
      vimStateEffect.of({
        mode: 'normal',
        insertSession: null,
        ...(vim.oneShotLine !== null && head === doc.line(line.number).to ? { oneShotLine: line.number } : {}),
        ...(last ? { lastEdit: insertionRecord(session) } : {}),
        marks: {
          '^': { pos: head },
          ...(last ? { '[': { pos: start, col: startCol }, ']': { pos: head } } : {}),
          ...filledMarks(filled),
        },
        desiredCol: wanted,
      }),
    ],
  });
  // Before it has gone back `.` repeats the change before this insertion, as after i_CTRL-O.
  if (session.outer) leaveTo(view, { ...session.outer, dotBefore: session.ended ? undefined : editBefore(vim.lastEdit, session) });
}

/** `<C-g>` with a line key: to the line below or above, at the column the insertion began in. */
function moveFromStart(view: EditorView, registers: RegisterBank, session: InsertSessionState, dir: 1 | -1): void {
  const { doc, selection } = view.state;
  const { head } = selection.main;
  const n = doc.lineAt(head).number + dir;
  if (n < 1 || n > doc.lines) {
    view.dispatch({ effects: vimStateEffect.of({ insertSession: session }) });
    return;
  }
  const { tabstop } = view.state.field(vimStateField).options;
  const from = doc.lineAt(Math.min(session.startPos, doc.length));
  const line = doc.line(n);
  const col = displayColOf(from.text, Math.min(session.startPos, doc.length) - from.from, tabstop);
  moveInInsert(view, registers, session, { head: line.from + colFromDisplayCol(line.text, col, tabstop, false), desiredCol: sameColumn(view.state, head, n, true, session.ended ? undefined : session.desiredCol).desiredCol });
}

/** An arrow or paging key. One that cannot move leaves the insertion as it is, as vim's beep does, but a page that goes nowhere fails. */
function moveByKey(view: EditorView, vim: VimEngineState, registers: RegisterBank, session: InsertSessionState, key: string, callbacks?: VimHostCallbacks): 'stays' | void {
  const { doc } = view.state;
  const { head } = view.state.selection.main;
  const line = doc.lineAt(head);
  const rel = head - line.from;
  const move = (to: number, desiredCol: number | null = null) => moveInInsert(view, registers, session, { head: to, desiredCol, end: head });
  // The first move of an insertion with a count wants the column it comes to, `<End>` too.
  const atEnd = session.repeatCount > 1 ? null : Number.POSITIVE_INFINITY;
  switch (key) {
    case '<Left>':
    case '<Right>': {
      if (key === '<Left>' ? rel === 0 : rel === line.length) {
        const to = head + (key === '<Left>' ? -1 : 1);
        return crossesLines(vim.options, key === '<Left>' ? '[' : ']') && to >= 0 && to <= doc.length ? move(to) : undefined;
      }
      const to = line.from + (key === '<Left>' ? prevCharPos(line.text, rel) : charEndAt(line.text, rel));
      // After <C-g>U the insertion goes on over the move.
      return session.keepsUndo && !session.ended ? insertEdit(view, session, { head: to, key: ['<C-g>', 'U', key], moves: true }) : move(to);
    }
    case '<Up>':
    case '<Down>': {
      const n = line.number + (key === '<Up>' ? -1 : 1);
      if (n < 1 || n > doc.lines) return;
      const to = sameColumn(view.state, head, n, true, session.ended ? undefined : session.desiredCol);
      return move(to.head, session.repeatCount > 1 && !session.ended ? null : to.desiredCol);
    }
    case '<Home>':
      return move(line.from, 0);
    case '<End>':
      return move(line.to, atEnd);
    case '<C-Home>':
      return move(0, 0);
    case '<C-End>':
      return move(doc.length, atEnd);
    case '<C-Left>':
    case '<C-Right>': {
      const at = new Walk(doc, head);
      const went = key === '<C-Left>' ? at.backToWordStart(false, false) : at.toNextWord(false, false);
      return at.pos !== head || went !== 'none' ? move(at.pos) : undefined;
    }
    default: {
      const { head: to, still } = scrollFrom(view, vim, head, key === '<PageUp>' ? '<C-b>' : '<C-f>', null, callbacks?.viewport);
      if (still) {
        if (view.state.selection.main.head !== head) view.dispatch({ selection: EditorSelection.cursor(head) });
        return 'stays';
      }
      move(to);
    }
  }
}
