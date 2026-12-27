import type { ChangeSpec, Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { InsertSessionState, RegisterContent, VimOptions } from './types';
import { beginUndoGroup, endUndoGroup, vimStateEffect, vimStateField, type VimEngineState } from './state';
import { charAt, charDisplayWidth, charEndAt, colFromDisplayCol, displayColOf, isBlankChar, prevCharPos, vimCharClass } from './unicode';
import { typedChars } from './keyNotation';
import { firstNonBlankInText } from './motions';
import { blanks, leadingWhitespace, lineIndentCols, makeIndent } from './formatters';
import { hasBackspaceMode, softTab } from './options';
import { beginEarlier, blockFrom, insertEdit, resumeInsertion, stopOf } from './insertSession';
import { linesFrom, type SavedLines } from './lineChanges';
import { putNothing, putText, textForNote } from './put';
import { commitChange, keepLine, placeCaret } from './undoStep';
import { breaksFor, gapFor, TOGETHER } from './wrapTyped';

/** How a register comes into the text: typed, typed with its control characters as they are but for a tab, put as it is, or put with the line's indent. A paste of the browser's is typed with its tabs as they are. */
export type RegisterWay = 'typed' | 'literal' | 'put' | 'indent' | 'pasted';

/** So many characters at most vim types in one go when a command types them. */
export const MOST_TOGETHER = 100;

/** How much at the end of a typed text went in last, and so is its last change. */
function tailOf(text: string): number {
  let from = text.length;
  while (from > 0 && TOGETHER.test(text[from - 1]!)) from--;
  const run = text.length - from;
  return run === 0 ? from - prevCharPos(text, from) : ((run - 1) % MOST_TOGETHER) + 1;
}

interface InsertTextOptions {
  /** In replace mode the text takes one character, which `<BS>` over its first gives back, or with `last` over its last. */
  single?: boolean | 'last';
  /** What the register `.` shows for it. */
  shown?: string;
  /** How much at its end is the last change, when that is not all of it. */
  tail?: number;
  /** It comes from a command, a mapping or a macro, and goes in together with what came right before it. */
  given?: boolean;
  /** It is no key that was typed for itself. */
  copied?: boolean;
  /** It is put and not typed: an accent of its own takes no character in replace mode, and undo keeps these lines. */
  put?: readonly SavedLines[];
}

/** The insertion as the last edit left it. */
const sessionNow = (view: EditorView) => view.state.field(vimStateField).insertSession!;

/** The end of what one key typed at `at`: an accent of its own is a key, and takes a character of the old text in replace mode. */
function typedEnd(text: string, at: number): number {
  const end = charEndAt(text, at);
  return /(?:\u200d|\ufe0f|\u20e3|\p{Emoji_Presentation})/u.test(text.slice(at, end)) ? end : at + String.fromCodePoint(text.codePointAt(at)!).length;
}

/** Inserts text in insert or replace mode; `keys` are those `.` types for it. */
export function insertLiteralText(view: EditorView, stored: InsertSessionState, text: string, keys: string | readonly string[], { single = false, shown = text, tail, given = false, copied, put }: InsertTextOptions = {}): void {
  const { doc } = view.state;
  const { from: head, to, empty } = view.state.selection.main;
  const session = resumeInsertion(stored, doc, head);
  const nextOf = put ? charEndAt : typedEnd;

  if (session.isReplace && session.byCells && empty) {
    if (copied && text === '\n') return typeOver(view, session, text, keys, shown, { width: 2 });
    if (single === 'last') {
      // Of a key's name only the last character takes any cells.
      insertEdit(view, session, { changes: { from: head, insert: text.slice(0, -1) }, head: head + text.length - 1, key: [], session: { insertedText: session.insertedText + text.slice(0, -1) } });
      return typeOver(view, sessionNow(view), text.slice(-1), keys);
    }
    const cells: number[] = [];
    for (let i = 0; i < text.length; i = nextOf(text, i)) cells.push(i);
    let s = session;
    cells.forEach((from, i) => {
      s = breakOver(view, s, text.slice(from, cells[i + 1]));
      typeOver(view, s, text.slice(from, cells[i + 1]), i === cells.length - 1 ? keys : [], shown === text ? undefined : i === 0 ? shown : '');
      s = sessionNow(view);
    });
    return;
  }

  // Replace mode types text with a line break as vim 9.2 does: characters
  // replace, a break goes in without taking one, and the characters after
  // it replace on the new line.
  if (session.isReplace && empty && !single && text.includes('\n') && text !== '\n') {
    const pieces = text.split(/(\n)/).filter((p) => p !== '');
    let s = session;
    pieces.forEach((piece, i) => {
      insertLiteralText(view, s, piece, i === pieces.length - 1 ? keys : []);
      s = sessionNow(view);
    });
    return;
  }

  const { options } = view.state.field(vimStateField);
  const line = doc.lineAt(head);
  if (session.isReplace && empty && !single && options.textwidth > 0 && head < line.to) {
    // Behind the last character that it types over it may break the line.
    let [over, old] = [0, head - line.from];
    for (; over < text.length && old < line.length; over = nextOf(text, over)) old = charEndAt(line.text, old);
    if (over < text.length) {
      insertLiteralText(view, session, text.slice(0, over), []);
      insertLiteralText(view, sessionNow(view), text.slice(over), keys);
      return;
    }
  }

  let end = to;
  const snaps = [...session.replaceSnapshots];
  if (session.isReplace && empty && !text.includes('\n')) {
    let old = head - line.from;
    const take = (pos: number, until: number) => {
      const oldEnd = old < line.length ? charEndAt(line.text, old) : old;
      snaps.push({ pos, end: until, oldChar: line.text.slice(old, oldEnd) });
      old = oldEnd;
    };
    if (single === 'last') take(head + text.length - 1, head + text.length);
    else if (single) {
      take(head, head + 1);
      for (let i = 1; i < text.length; i++) snaps.push({ pos: head + i, end: head + i + 1, oldChar: '' });
    }
    else for (let i = 0; i < text.length; i = nextOf(text, i)) take(head + i, head + nextOf(text, i));
    end = line.from + old;
  }
  // A key's name, a tab's spaces and what is typed over come in one by one.
  const last = tail ?? (single ? 1 : session.isReplace ? text.length - prevCharPos(text, text.length) : text.length);
  const until = head + text.length;
  let run: InsertSessionState['run'];
  if (given && !session.isReplace && Array.from(text).every((ch) => TOGETHER.test(ch))) {
    // One from `<C-v>` begins anew, and so does the last of a key's name.
    const from = single ? until - 1 : !copied && session.run?.to === head ? session.run.from : head;
    run = { from: from + MOST_TOGETHER * Math.floor((until - from - 1) / MOST_TOGETHER), to: until };
    // What a mapping or a macro types behind the text of a register goes in with the end of that.
  } else if (tail !== undefined && !put && !session.isReplace && TOGETHER.test(shown.slice(-1))) run = { from: until - tail, to: until };
  // In replace mode only what is typed at the end of a line breaks it.
  const wraps = options.textwidth > 0 && (!session.isReplace || head === line.to) ? breaksFor(line.text.slice(0, head - line.from), text, options) : null;
  if (wraps?.closes && !session.isReplace) end += leadingWhitespace(line.text.slice(end - line.from)).length;
  let first: number | undefined;
  if (wraps && (given || tail !== undefined)) {
    // Vim takes on characters for one run only while they are short of the width.
    const goesOn = run && run.from < head && wraps.last === head - line.from && displayColOf(line.text, wraps.last, options.tabstop) < options.textwidth;
    first = goesOn ? run!.from : wraps.last + line.from;
    run = TOGETHER.test(text.slice(-1)) ? { from: first, to: until } : undefined;
  }
  const breaks = wraps?.breaks.map((one) => ({ ...one, from: one.from + line.from, to: one.to + line.from })) ?? [];
  insertEdit(view, session, {
    changes: { from: head, to: end, insert: text },
    head: until,
    key: keys,
    session: { replaceSnapshots: snaps, insertedText: session.insertedText + shown, run, copied },
    mark: first ?? run?.from ?? (wraps ? prevCharPos(text, text.length) + head : undefined) ?? (last < text.length ? until - last : undefined),
    ...(breaks.length > 0 ? { breaks } : {}),
    ...(put ? { lines: put } : {}),
  });
}

interface TypeOverOptions {
  /** For a line break, the column it was typed at, where blanks before it went. */
  typedAt?: number;
  /** It is a break of 'textwidth'. */
  wraps?: boolean;
  /** A line break from `<C-v>` stands for a character that vim shows in two cells, and takes no more than those. */
  width?: number;
}

/** One character after `gR` takes the cells it covers: a tab there gets narrower, and spaces fill up a character it covers in part. */
function typeOver(view: EditorView, session: InsertSessionState, ch: string, keys: string | readonly string[], shown = ch, { typedAt, wraps = false, width }: TypeOverOptions = {}): void {
  const { doc, selection } = view.state;
  const { head } = selection.main;
  const line = doc.lineAt(head);
  if (ch === '\n' && width === undefined) {
    // The rest of the line goes, and the next one is typed over; behind the last one that was there comes a new one.
    const added = line.number >= Math.min(doc.lines, session.lineCount ?? doc.lines) ? ch : '';
    const oldChar = doc.sliceString(head, line.to) + (added ? '' : '\n');
    const again = line.number < (session.lastOver ?? 0);
    const changes = { from: head, to: line.to, insert: added };
    insertEdit(view, session, {
      changes: head < line.to || added ? changes : undefined,
      head: head + 1,
      key: keys,
      session: { replaceSnapshots: [...session.replaceSnapshots, { pos: head, end: head + 1, oldChar }], insertedText: session.insertedText + shown, lastOver: Math.max(line.number + 1, session.lastOver ?? 0) },
      mark: head,
      ...(added ? {} : { lines: [linesFrom(line.number + 1)] }),
      // The marks behind a break of 'textwidth' go along to the new line, and stay in their column.
      ...(added && wraps ? { wrapped: { line: line.number, breaks: [{ to: head - line.from, indent: head - line.from }] } } : {}),
    });
    // `U` has the line typed over next, but no line at all when the insertion was on it before.
    if (!added && again) view.dispatch({ effects: vimStateEffect.of({ lineUndo: null }) });
    else if (!added) keepLine(view, undefined, typedAt ?? head - line.from);
    return;
  }
  const { tabstop } = view.state.field(vimStateField).options;
  let col = displayColOf(line.text, head - line.from, tabstop);
  const until = col + (width ?? charDisplayWidth(ch, col, tabstop));
  let to = head - line.from;
  while (to < line.length && col < until) {
    const end = charEndAt(line.text, to);
    const next = col + charDisplayWidth(line.text.slice(to, end), col, tabstop);
    if (next > until && line.text[to] === '\t') break;
    [to, col] = [end, next];
  }
  const pad = Math.max(0, col - until);
  const oldChar = doc.sliceString(head, line.from + to);
  insertEdit(view, session, {
    changes: { from: head, to: line.from + to, insert: ch + ' '.repeat(pad) },
    head: head + ch.length,
    key: keys,
    session: { replaceSnapshots: [...session.replaceSnapshots, { pos: head, end: head + ch.length, oldChar, pad }], insertedText: session.insertedText + shown },
  });
}

/** A line break after `gR`, and with 'autoindent' the indent of the line typed over the next one. An indent nobody typed after goes. */
function breakOverLine(view: EditorView, stored: InsertSessionState, keys: string | readonly string[], shown?: string, wraps = false): void {
  const { options } = view.state.field(vimStateField);
  const { head } = view.state.selection.main;
  const line = view.state.doc.lineAt(head);
  const before = line.text.slice(0, head - line.from);
  const indent = stored.nextIndent ?? (options.autoindent ? makeIndent(lineIndentCols(before, options.tabstop), options) : '');
  const now = () => sessionNow(view);
  const from = stored.autoIndentUntouched && stored.autoIndentLine === line.number ? line.from + before.trimEnd().length : head;
  // What those blanks covered is given back first, so that the break takes it. Until the first edit the state still has the insertion before the caret moved.
  cellsBack(view, stored, from, []);
  typeOver(view, from < head ? now() : stored, '\n', keys, shown, { typedAt: head - line.from, wraps });
  for (const one of indent) typeOver(view, now(), one, [], '');
  const typed = keys.length > 0 && options.autoindent;
  view.dispatch({ effects: vimStateEffect.of({ insertSession: { ...now(), nextIndent: undefined, autoIndentLine: typed ? line.number + 1 : null, autoIndentUntouched: typed, autoIndentCol: typed ? indent.length : undefined } }) });
}

/** 'textwidth' after `gR`, before `ch` is typed: the words past it are taken back, and typed over the next line. */
function breakOver(view: EditorView, stored: InsertSessionState, ch: string): InsertSessionState {
  const { textwidth, tabstop } = view.state.field(vimStateField).options;
  let session = stored;
  const now = () => (session = sessionNow(view));
  while (textwidth > 0 && !/\s/.test(ch)) {
    const { head } = view.state.selection.main;
    const { from, text } = view.state.doc.lineAt(head);
    const before = text.slice(0, head - from);
    const col = displayColOf(before, before.length, tabstop);
    const place = col + charDisplayWidth(ch, col, tabstop) > textwidth ? gapFor(before, textwidth, tabstop) : null;
    if (!place) break;
    cellsBack(view, session, from + place.from, []);
    breakOverLine(view, now(), [], '', true);
    for (const one of before.slice(place.to)) typeOver(view, now(), one, [], '');
    now();
  }
  return session;
}

/** `<CR>`: with 'autoindent' the indent goes on, in place of the blanks behind the caret; one nobody typed after goes. */
export function insertBreak(view: EditorView, { options }: VimEngineState, session: InsertSessionState): void {
  const { doc, selection } = view.state;
  const { from: head, to } = selection.main;
  if (session.isReplace && session.byCells && head === to) return breakOverLine(view, session, '<CR>');
  const line = doc.lineAt(head);
  const { autoindent } = options;
  const indent = session.nextIndent ?? (autoindent ? makeIndent(lineIndentCols(line.text.slice(0, head - line.from), options.tabstop), options) : '');
  const from = session.autoIndentUntouched && session.autoIndentLine === line.number ? line.from + line.text.slice(0, head - line.from).trimEnd().length : head;
  const skip = autoindent ? leadingWhitespace(doc.sliceString(to, doc.lineAt(to).to)).length : 0;
  const start = from + 1;
  insertEdit(view, session, {
    changes: { from, to: to + skip, insert: `\n${indent}` },
    head: start + indent.length,
    key: '<CR>',
    session: {
      autoIndentLine: autoindent ? line.number + 1 : null,
      autoIndentUntouched: autoindent,
      autoIndentCol: indent.length,
      nextIndent: undefined,
      insertedText: `${session.insertedText}\n`,
      // In replace mode the indent took no characters: <BS> over it takes it out, and goes on to give back what stood before the break.
      ...(session.isReplace
        ? { replaceSnapshots: [...session.replaceSnapshots.filter(({ end }) => end <= from), ...(skip > 0 ? [{ pos: from, end: start, oldChar: doc.sliceString(to, to + skip) }] : []), ...Array.from(indent, (_, i) => ({ pos: start + i, end: start + i + 1, oldChar: '' }))] }
        : {}),
    },
  });
}

/** `<Tab>`: blanks up to the next stop, or a tab. With 'softtabstop' and noexpandtab the blanks before the caret become tabs where they fit. */
export function insertTab(view: EditorView, { options }: VimEngineState, session: InsertSessionState): void {
  const { from: head, to } = view.state.selection.main;
  const line = view.state.doc.lineAt(head);
  const soft = softTab(options);
  const col = displayColOf(line.text, head - line.from, options.tabstop);
  const until = col + tabCells(options, col);
  if (options.expandtab || !soft) {
    insertLiteralText(view, session, options.expandtab ? ' '.repeat(until - col) : '\t', '<Tab>', { single: !session.byCells, shown: '\t' });
    return;
  }
  // In replace mode only blanks typed in this insertion become tabs.
  const least = session.isReplace && session.startPos >= line.from ? session.startPos - line.from : 0;
  let run = head - line.from;
  while (run > least && isBlankChar(line.text[run - 1]!)) run--;
  const old = line.text.slice(run, head - line.from);
  const from = displayColOf(line.text, run, options.tabstop);
  const put = blanks(from, until - from, options);
  let same = 0;
  while (same < old.length && old[same] === put[same]) same++;
  const start = line.from + run + same;
  if (session.isReplace) return tabOver(view, session, start, put.slice(same), until - col);
  insertEdit(view, session, {
    changes: { from: start, to, insert: put.slice(same) },
    head: line.from + run + put.length,
    key: '<Tab>',
    session: { insertedText: `${session.insertedText}\t`, ...(session.startPos > start && session.startPos <= line.to ? { startPos: start, startCol: undefined, blockInsert: blockFrom(session.blockInsert, line.number, start - line.from) } : {}) },
    // Vim puts the blanks in one by one before it makes tabs of them.
    mark: { col: head - line.from + until - col - 1, pos: Math.min(head + until - col - 1, line.from + run + put.length + line.to - to) },
  });
}

/** The same in replace mode: `cells` spaces come in, the first over a character, and with the blanks from `start` on they become `put`. */
function tabOver(view: EditorView, stored: InsertSessionState, start: number, put: string, cells: number): void {
  const now = () => sessionNow(view);
  const shown = `${stored.insertedText}\t`;
  insertLiteralText(view, stored, ' '.repeat(cells), [], { single: !stored.byCells });
  const { head } = view.state.selection.main;
  if (view.state.sliceDoc(start, head) === put) return insertEdit(view, now(), { head, key: '<Tab>', session: { insertedText: shown } });
  if (stored.byCells) {
    cellsBack(view, now(), start, []);
    for (const ch of put) typeOver(view, now(), ch, [], '');
    return insertEdit(view, now(), { head: view.state.selection.main.head, key: '<Tab>', session: { insertedText: shown } });
  }
  // What the blanks replaced belongs to the last tab, which takes the place of most of them.
  const { replaceSnapshots: snaps } = now();
  const kept = snaps.filter((one) => one.end <= start);
  const taken = snaps.slice(kept.length);
  const last = put.lastIndexOf('\t');
  const spaces = put.length - 1 - last;
  const over = taken.slice(0, taken.length - spaces);
  const each = Array.from(put, (_, i) => {
    const mine = i < last ? over.slice(i, i + 1) : i === last ? over.slice(last) : taken.slice(taken.length - put.length + i).slice(0, 1);
    return { pos: start + i, end: start + i + 1, oldChar: mine.map((one) => one.oldChar).join('') };
  });
  const line = view.state.doc.lineAt(head);
  const mark = { col: head - 1 - line.from, pos: Math.min(head - 1, line.to - (head - start) + put.length) };
  insertEdit(view, now(), { changes: { from: start, to: head, insert: put }, head: start + put.length, mark, key: '<Tab>', session: { insertedText: shown, replaceSnapshots: [...kept, ...each] } });
}

/** How far a `<Tab>` goes from display column `col`. */
function tabCells(options: VimOptions, col: number): number {
  const by = softTab(options) || Math.max(1, options.tabstop);
  return by - (col % by);
}

/** `<BS>` with 'softtabstop': back over blanks to the stop before, a tab giving spaces for the rest. Null where it takes one character. */
function softBack(options: VimOptions, session: InsertSessionState, text: string): { to: number; pad: number } | null {
  const by = softTab(options);
  const last = text.at(-1);
  if (!by || (last !== '\t' && last !== ' ')) return null;
  // Not over a space that was typed, unless one of these keys came after it.
  if (last === ' ' && session.insertedKeys.filter((k) => /^(?: |<(?:Tab|CR|C-[td])>)$/.test(k)).at(-1) === ' ') return null;
  const cells = displayColOf(text, text.length, options.tabstop);
  const want = cells - 1 - ((cells - 1) % by);
  let to = text.length;
  while (to > 0 && isBlankChar(text[to - 1]!)) to--;
  for (let col = displayColOf(text, to, options.tabstop); ;) {
    const next = col + charDisplayWidth(text[to]!, col, options.tabstop);
    if (next > want) return { to, pad: Math.max(0, want - col) };
    [to, col] = [to + 1, next];
  }
}

const keysOf = (text: string, literal: boolean) =>
  Array.from(text, (c) => (c === '\n' ? ['<CR>'] : c === '\t' ? (literal ? ['<C-v>', '<Tab>'] : ['<Tab>']) : [c])).flat();

/** Types text as if from the keyboard: a line break and a tab do what their keys do, unless `literal`. */
function typeText(view: EditorView, text: string, literal: boolean): void {
  const { options, insertSession } = view.state.field(vimStateField);
  if (!insertSession || !text) return;
  const { head } = view.state.selection.main;
  const spaces = options.expandtab && !literal && text.includes('\t');
  // How many spaces a tab gives, a break of 'textwidth' before it decides too: then it goes in piece by piece.
  if (!options.autoindent && !insertSession.isReplace && (options.expandtab || !softTab(options)) && !(spaces && options.textwidth > 0)) {
    let typed = text;
    if (spaces) {
      const line = view.state.doc.lineAt(head);
      const before = displayColOf(line.text, head - line.from, options.tabstop);
      typed = text.split('\n').map((l, i) => {
        let out = '';
        let col = i === 0 ? before : 0;
        for (const part of l.split(/(\t)/)) {
          const add = part === '\t' ? ' '.repeat(tabCells(options, col)) : part;
          out += add;
          col = part === '\t' ? col + add.length : displayColOf(' '.repeat(col) + add, col + add.length, options.tabstop);
        }
        return out;
      }).join('\n');
    }
    insertLiteralText(view, insertSession, typed, keysOf(text, literal), { shown: text, tail: tailOf(text) });
    return;
  }
  for (const piece of text.split(literal ? /(\n)/ : /([\n\t])/)) {
    const vim = view.state.field(vimStateField);
    const session = resumeInsertion(vim.insertSession!, view.state.doc, view.state.selection.main.from);
    if (piece === '\n') insertBreak(view, vim, session);
    else if (piece === '\t' && !literal) insertTab(view, vim, session);
    else if (piece) insertLiteralText(view, session, piece, keysOf(piece, literal), session.isReplace ? {} : { tail: tailOf(piece) });
  }
}

function hasNonSpaceControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if ((code < 0x20 && code !== 0x09 && code !== 0x0a) || code === 0x7f) return true;
  }
  return false;
}

/** The keys `<C-r>` types for a register with more in it than text: an `<Esc>` ends the insertion, and the rest are commands. Null for text. */
export const typesKeys = ({ keys, text }: RegisterContent): string[] | null =>
  (keys || hasNonSpaceControl(text) ? typedChars(keys ?? text) : null);

/** In replace mode as many characters go first as are put. */
function takeAhead(view: EditorView, count: number): void {
  const { head } = view.state.selection.main;
  const line = view.state.doc.lineAt(head);
  let to = head - line.from;
  for (let left = count; left > 0 && to < line.length; left--) to = charEndAt(line.text, to);
  commitChange(view, 'replace-char', { changes: { from: head, to: line.from + to }, caret: head, lines: [linesFrom(line.number)] });
}

/** `<C-r><C-o>` and `<C-r><C-p>`: a put with the caret behind it. Right after a move it is no part of an insertion, and begins none. */
function putInside(view: EditorView, content: RegisterContent | null, name: string, way: 'put' | 'indent', over = false): void {
  const now = () => view.state.field(vimStateField);
  const { lines } = view.state.doc;
  beginUndoGroup(view);
  try {
    if (over) takeAhead(view, Array.from(content?.text ?? '').length);
    if (content?.text) putText(view, now(), content, { before: true, count: 1, afterEnd: true, adjustIndent: way === 'indent' });
    else putNothing(view, name, content);
  } finally {
    endUndoGroup(view);
  }
  const { insertSession: s } = now();
  if (!s || s.ended) return;
  const [key, char] = way === 'put' ? ['<C-o>', '\x0f'] : ['<C-p>', '\x10'];
  view.dispatch({
    effects: vimStateEffect.of({
      insertSession: {
        ...s,
        run: undefined,
        insertedKeys: [...s.insertedKeys, '<C-r>', key, name],
        insertedText: `${s.insertedText}\x12${char}${name}`,
        autoIndentLine: s.autoIndentLine === null ? null : s.autoIndentLine + view.state.doc.lines - lines,
      },
    }),
  });
}

/** `<C-r>`: the text of a register; `name` when `.` is to read it again, which it does only for text that was put. */
export function insertRegister(view: EditorView, content: RegisterContent | null, name: string, way: RegisterWay = 'typed'): void {
  const { insertSession } = view.state.field(vimStateField);
  if (!insertSession) return;
  // The last small deletion is put too, which shows only where it begins no insertion.
  const puts = name === '-' && content?.type === 'charwise' && !!insertSession.ended;
  if (way === 'put' || way === 'indent') return putInside(view, content, name, way);
  if (puts) return putInside(view, content, name, 'put', insertSession.isReplace);
  const text = content && textForNote(content.text);
  if (!text) return;
  if (name !== '-' || content.type !== 'charwise') return typeText(view, text, way === 'pasted');
  const { number } = view.state.doc.lineAt(view.state.selection.main.head);
  insertLiteralText(view, insertSession, text, ['<C-r>', name], { tail: text.length, put: [{ first: number + 1, countA: 0, countB: 0 }, linesFrom(number)] });
  // It is put there: the marks go around it at once, and in replace mode Backspace only moves over it.
  // One with a line break, which only `:let` makes, vim puts twice there: here what it replaced comes back.
  const { insertSession: session } = view.state.field(vimStateField);
  const { head } = view.state.selection.main;
  const from = head - text.length;
  placeCaret(view, head, {
    marks: { '[': { pos: from }, ']': { pos: from + prevCharPos(text, text.length) } },
    ...(session?.isReplace && !text.includes('\n') ? { insertSession: { ...session, replaceSnapshots: insertSession.replaceSnapshots } } : {}),
  });
}

/** Going back over the start of the line it began on, an insertion keeps the one above it too. */
const linesJoined = (line: number, countB = 1): SavedLines[] => [{ first: line - 1, countA: 2, countB }];

/** Deletes back to `from`, as `key` does, and puts `pad` spaces there; in replace mode it gives the replaced characters back. */
function deleteBack(view: EditorView, session: InsertSessionState, from: number, key: string, pad = 0): void {
  const { doc, selection } = view.state;
  const { head } = selection.main;
  if (session.isReplace) return replaceBack(view, session, from, key);
  const insertedText = session.insertedText.slice(0, Math.max(0, session.insertedText.length - (head - from)));
  // Over the break in front of the line it began on, the insertion begins there.
  const line = doc.lineAt(head);
  const joined = head === line.from && doc.lineAt(Math.min(session.startPos, doc.length)).number === line.number;
  insertEdit(view, session, {
    changes: { from, to: head, insert: ' '.repeat(pad) },
    head: from + pad,
    key,
    session: { insertedText, ...(joined ? { startPos: from, startCol: undefined } : {}) },
    ...(pad ? { mark: from + pad - 1 } : {}),
    ...(joined ? { lines: linesJoined(line.number) } : {}),
  });
}

/**
 * Replace mode back to `from`: each character typed in this insertion gives back
 * the one it replaced, over the others the caret only moves (vim's `replace_do_bs`).
 * A line break is deleted when this insertion typed it, and else moved over.
 */
function replaceBack(view: EditorView, session: InsertSessionState, from: number, key: string | readonly string[]): void {
  const { doc } = view.state;
  let { head } = view.state.selection.main;
  if (session.byCells) return cellsBack(view, session, from, key);
  const line = doc.lineAt(head);
  if (head === line.from) {
    const first = doc.lineAt(Math.min(session.startPos, doc.length)).number;
    // The blanks 'autoindent' took behind the break come back.
    const last = session.replaceSnapshots.at(-1);
    const taken = last?.end === head && last.pos === from ? last.oldChar : null;
    return insertEdit(view, session, {
      changes: line.number > first ? { from, to: head, insert: taken ?? '' } : undefined,
      ...(taken ? { mark: from } : {}),
      head: from,
      key,
      session: { replaceSnapshots: taken === null ? [...session.replaceSnapshots] : session.replaceSnapshots.slice(0, -1), ...(line.number === first ? { startPos: from, startCol: undefined } : {}) },
      ...(line.number === first ? { lines: linesJoined(line.number, 2) } : {}),
    });
  }
  const snaps = [...session.replaceSnapshots];
  const changes: ChangeSpec[] = [];
  while (head > from) {
    const last = snaps.at(-1);
    if (last && last.end === head && last.pos >= line.from) {
      snaps.pop();
      changes.push({ from: last.pos, to: head, insert: last.oldChar });
      head = last.pos;
    } else head = line.from + prevCharPos(line.text, head - line.from);
  }
  insertEdit(view, session, { changes: changes.length > 0 ? changes : undefined, head, key, session: { replaceSnapshots: snaps } });
}

/** The same after `gR`, one character at a time: each gives back all it covered, a line's rest too. */
function cellsBack(view: EditorView, stored: InsertSessionState, from: number, key: string | readonly string[]): void {
  let session = stored;
  for (let { head } = view.state.selection.main; head > from; { head } = view.state.selection.main) {
    const last = session.replaceSnapshots.at(-1);
    const typed = last?.end === head;
    // A break that took nothing with it was only moved over.
    const gives = typed && last!.oldChar !== '\n';
    const { from: start, text } = view.state.doc.lineAt(head);
    const to = typed ? last!.pos : head === start ? head - 1 : start + prevCharPos(text, head - start);
    const { doc } = view.state;
    const above = head === start && doc.lineAt(Math.min(session.startPos, doc.length)).from === start;
    insertEdit(view, session, {
      changes: gives ? { from: to, to: head + (last!.pad ?? 0), insert: last!.oldChar } : undefined,
      head: to,
      ...(gives && head === start && last!.oldChar !== '' ? { mark: to } : {}),
      key: to <= from ? key : [],
      session: { replaceSnapshots: typed ? session.replaceSnapshots.slice(0, -1) : session.replaceSnapshots, ...(above ? { startPos: to, startCol: undefined } : {}) },
      ...(above ? { lines: linesJoined(doc.lineAt(head).number, 2) } : {}),
    });
    session = sessionNow(view);
  }
}

/**
 * What replace mode gives back once the indent of the line at `from` changed: behind the
 * indent it goes along `by` that much, and in it the blanks that came in took nothing.
 */
function shiftedSnapshots({ replaceSnapshots: snaps, startPos }: InsertSessionState, from: number, by: number | null, head: number, to: number): InsertSessionState['replaceSnapshots'] {
  const mine = snaps.filter(({ pos }) => pos >= from);
  const kept = snaps.slice(0, snaps.length - mine.length);
  const textOf = (gone: typeof snaps) => gone.map((one) => one.oldChar).join('');
  /** With the line break comes back what the blanks took that are gone from the start of the line. */
  const withBreak = (oldChar: string) => {
    if (startPos >= from || !oldChar) return kept;
    const over = kept.at(-1)?.end === from ? kept.pop()!.oldChar : '';
    return [...kept, { pos: from - 1, end: from, oldChar: over + oldChar }];
  };
  if (by !== null) {
    const moved = mine.map((one) => ({ ...one, pos: one.pos + by, end: one.end + by }));
    return [...withBreak(textOf(moved.filter(({ pos }) => pos < from))), ...moved.filter(({ pos }) => pos >= from)];
  }
  if (to >= head) return [...snaps, ...Array.from({ length: to - head }, (_, i) => ({ pos: head + i, end: head + i + 1, oldChar: '' }))];
  // What the blanks that went had taken comes back with the one before them, or with the line break.
  const left = mine.length - (head - to) - 1;
  const oldChar = textOf(mine.slice(Math.max(0, left)));
  if (to > from) return [...kept, ...mine.slice(0, Math.max(0, left)), ...(left >= 0 || oldChar ? [{ pos: to - 1, end: to, oldChar }] : [])];
  return withBreak(oldChar);
}

/** Whether 'backspace' lets those keys delete at `head`: over a line's start, over the insertion's, over an indent that came by itself. */
export function deletesBefore(doc: Text, options: VimOptions, session: InsertSessionState, head: number): boolean {
  const { from, to } = doc.lineAt(head);
  if (head === 0 || (head === from && !hasBackspaceMode(options, 'eol'))) return false;
  const { autoIndentCol: indent = 0, ended } = session;
  if (!ended && indent > 0 && head - from <= indent && !hasBackspaceMode(options, 'indent')) return false;
  if (hasBackspaceMode(options, 'start')) return true;
  // After a move the insertion's start is here.
  const stop = stopOf(session) ?? doc.lineAt(session.startPos).to;
  return !ended && (stop < from || head > stop || stop > to);
}

/** Spaces that replace mode puts where a tab went back only in part: they take no characters, but after `gR` cells. */
function padOver(view: EditorView, pad: number): void {
  for (let i = 0; i < pad; i++) {
    const session = view.state.field(vimStateField).insertSession!;
    const { head } = view.state.selection.main;
    if (session.byCells) typeOver(view, session, ' ', [], '');
    else insertEdit(view, session, { changes: { from: head, insert: ' ' }, head: head + 1, key: [], session: { replaceSnapshots: [...session.replaceSnapshots, { pos: head, end: head + 1, oldChar: '' }] } });
  }
}

/** `<BS>`, `<C-w>` and `<C-u>`. */
export function deleteBefore(view: EditorView, { options }: VimEngineState, session: InsertSessionState, key: '<BS>' | '<C-w>' | '<C-u>'): void {
  const { doc, selection } = view.state;
  const { head } = selection.main;
  const { from: start, text } = doc.lineAt(head);
  if (head === start) return deleteBack(view, session, head - 1, key);
  const rel = head - start;
  let to = prevCharPos(text, rel);
  if (key === '<BS>') {
    const soft = softBack(options, session, text.slice(0, rel));
    if (!soft || !session.isReplace) return deleteBack(view, session, start + (soft?.to ?? to), key, soft?.pad);
    // Left of where the insertion began these give nothing back, the caret only goes over it.
    to = start + soft.to;
    const until = Math.max(to, session.startPos < start ? to : Math.min(session.startPos, head));
    if (until < head) replaceBack(view, session, until, until === to ? key : []);
    if (until > to) insertEdit(view, sessionNow(view), { head: to, key, session: {} });
    return padOver(view, soft.pad);
  }
  if (key === '<C-w>') {
    while (to > 0 && isBlankChar(charAt(text, to))) to = prevCharPos(text, to);
    const cls = vimCharClass(charAt(text, to));
    while (to > 0 && !isBlankChar(charAt(text, to)) && vimCharClass(charAt(text, prevCharPos(text, to))) === cls) to = prevCharPos(text, to);
  } else {
    // Only with 'autoindent' does the indent stay.
    const indent = !options.autoindent || /^[ \t]*$/.test(text) ? 0 : firstNonBlankInText(text);
    to = rel > indent ? indent : 0;
  }
  // They stop once at the place the insertion began.
  const stop = hasBackspaceMode(options, 'nostop') ? null : stopOf(session);
  deleteBack(view, session, stop !== null && head > stop && start + to < stop && stop >= start ? stop : start + to, key);
}

/** The insertion's start at column `col` of a line, which may be shorter. */
const startAt = (from: number, length: number, col: number) => ({ startPos: from + Math.min(col, length), startCol: col > length ? col : undefined });

/** `<C-t>` and `<C-d>`: the line's indent, to the next multiple of 'shiftwidth'. After `0` or `^` typed before it, `<C-d>` takes that and all of it. */
export function shiftIndent(view: EditorView, { options }: VimEngineState, stored: InsertSessionState, key: '<C-t>' | '<C-d>'): void {
  const typed = stored.copied ? undefined : stored.insertedKeys.at(-1);
  const { head: end } = view.state.selection.main;
  const all = key === '<C-d>' && end > view.state.doc.lineAt(end).from && (typed === '0' || typed === '^');
  // The `0` goes first, in replace mode for what it replaced, and the indent is that of the line without it.
  if (all && stored.isReplace) replaceBack(view, stored, end - 1, []);
  const { doc, selection } = view.state;
  const session = beginEarlier(all && stored.isReplace ? sessionNow(view) : stored, doc, selection.main.head);
  const { head } = selection.main;
  const line = doc.lineAt(head);
  const zero = all && !stored.isReplace;
  const rel = head - line.from - (zero ? 1 : 0);
  const text = zero ? line.text.slice(0, rel) + line.text.slice(rel + 1) : line.text;
  const ws = leadingWhitespace(text);
  const cols = lineIndentCols(text, options.tabstop);
  const sw = Math.max(1, options.shiftwidth || options.tabstop);
  const next = all ? 0 : (key === '<C-t>' ? Math.floor(cols / sw) + 1 : Math.max(0, Math.ceil(cols / sw) - 1)) * sw;
  let indent = makeIndent(next, options);
  let at = rel;
  if (rel < ws.length) {
    // In the indent the caret stays as many cells before the text as it was, with blanks put in where a tab spans that place.
    const cells = Math.max(0, next - cols + displayColOf(text, rel, options.tabstop));
    at = colFromDisplayCol(indent, cells, options.tabstop, false);
    const short = ' '.repeat(Math.max(0, cells - displayColOf(indent, at, options.tabstop)));
    indent = indent.slice(0, at) + short + indent.slice(at);
    at += short.length;
  } else at = Math.max(0, rel + indent.length - ws.length);
  const moved = indent.length - ws.length;
  const newLength = text.length + moved;
  // The indent changed under the caret or right before it takes the insertion's start to column 0.
  const startCol = session.startCol ?? session.startPos - line.from;
  const inIndent = zero && rel <= ws.length;
  const to = line.from + at;
  const start: Partial<InsertSessionState> = session.startPos >= line.from && session.startPos <= line.to ? startAt(line.from, newLength, startCol === 0 || rel <= ws.length ? 0 : Math.max(0, startCol + moved)) : {};
  if (start.startPos !== undefined) start.blockInsert = blockFrom(session.blockInsert, line.number, start.startPos - line.from);
  const byCells = session.byCells && session.isReplace;
  // After `^` the next line gets this one's indent again. On a line with nothing else the indent still came by itself.
  const restored: Partial<InsertSessionState> = {
    autoIndentUntouched: session.autoIndentUntouched && ws === text,
    ...(all && typed === '^' ? { nextIndent: options.autoindent ? makeIndent(cols, options) : '' } : {}),
  };
  if (byCells && indent !== ws) {
    // After `gR` what follows stays in its cells: the line is taken back, and this much of the new one typed over it.
    // At the start of the line nothing goes back: what is typed over must know of an insertion that begins here.
    view.dispatch({ effects: vimStateEffect.of({ insertSession: session }) });
    cellsBack(view, session, line.from, []);
    const now = () => sessionNow(view);
    for (const ch of (indent + text.slice(ws.length)).slice(0, at)) typeOver(view, now(), ch, [], '');
    const { head: caret } = view.state.selection.main;
    const alone = view.state.doc.lineAt(caret).text.trim() === '';
    return insertEdit(view, now(), { head: caret, key, ...(at === 0 ? { mark: line.from } : {}), session: { ...start, ...restored, autoIndentUntouched: session.autoIndentUntouched && alone } });
  }
  if (byCells) return insertEdit(view, session, { head: to, key, session: { ...start, ...restored }, ...(at > 0 ? { mark: line.from + prevCharPos(text, at) } : {}) });
  insertEdit(view, session, {
    changes: [{ from: line.from, to: line.from + ws.length + (inIndent ? 1 : 0), insert: indent }, ...(zero && !inIndent ? [{ from: head - 1, to: head }] : [])],
    head: to,
    key,
    // The indent changes last.
    ...(zero && moved !== 0 ? { mark: line.from } : {}),
    session: {
      autoIndentCol: rel <= ws.length ? 0 : Math.max(0, (session.autoIndentCol ?? 0) + moved),
      ...(session.isReplace ? { replaceSnapshots: shiftedSnapshots(session, line.from, rel > ws.length ? moved : null, head, to) } : {}),
      ...start,
      ...restored,
    },
  });
}
