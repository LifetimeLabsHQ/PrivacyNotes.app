import type { EditorView } from '@codemirror/view';
import { align, deleteOrYank, joinLines, moveOrCopy, putLines, retab, shift } from './exLines';
import { DONE, keepMessage, noteSearch, printLines, refuse, rememberPattern, setExMessage, show, vimOf, type ExCall, type ExExecutionContext, type ExResult, type ExRun } from './exCall';
import { runGlobal } from './exGlobal';
import { assign } from './exLet';
import { countsOf, readName, splitArgs, type ExName } from './exNames';
import { INVALID_RANGE, modifiersFirst, NO_RANGE, parseExRange, skipRange, type ParsedExRange } from './exRange';
import { deleteMarks, goToByte, goToLine, lineNumber, print, printScreen, setMark, showHistory, showMarks, showPlaces } from './exShow';
import { sortLines, uniqueLines } from './exSort';
import { sayCharacter } from './charInfo';
import { asTyped, isPassed, staysAfter, wrapNote } from './lineNotes';
import { typedChars } from './keyNotation';
import { typedLine } from './promptKeys';
import { canPlay, playedAs } from './registers';
import { substitute } from './exSubstitute';
import { enterInsertMode } from './insert';
import { placeAt } from './marks';
import { mapCommandNamed } from './mappings';
import { columnAtPrompt, desiredColumn, wantedCol } from './motions';
import { movesText } from './options';
import { PatternError } from './patterns';
import { redoCommand, timeCommand, undoCommand, undoList } from './undoCommands';
import { beginUndoGroup, createEmptyPending, endUndoGroup, vimStateEffect, vimStateField } from './state';
import type { ExCommandHandler, SaidByApp } from './types';
import { charAt, charEndAt, displayColOf } from './unicode';
import { columnsOf } from './screenRows';
import { placeCaret } from './undoStep';

export type { ExExecutionContext, ExResult };

/** So deep may commands run themselves. Vim's 200 are close to all the stack a browser has. */
const MAX_NORMAL_DEPTH = 48;
const TOO_DEEP = 'E169: Command too recursive';
let normalDepth = 0;

/** Runs a whole command line, its commands parted by `|`. All they change is one undo step, as in vim. */
export function executeExCommandLine(commandLine: string, ctx: ExExecutionContext, recordLast: boolean): ExResult {
  const { view, registers } = ctx;
  if (!commandLine.trim()) return DONE;
  const run: ExRun = ctx.goesOn ?? { ctx, printed: [], told: vimOf(ctx).message, before: vimOf(ctx).message, lastCommand: registers.get(':')?.text ?? '', line: commandLine, runLine };
  run.ctx = ctx;
  keepMessage(run);
  const { doc, selection: { main: { head } } } = view.state;
  [run.from, run.wanted] = [head, desiredColumn(view.state, head)];
  if (ctx.measures || !vimOf(ctx).options.startofline) view.dispatch({ effects: vimStateEffect.of({ desiredCol: ctx.measures ? null : run.wanted }) });
  // Vim turns it round when it looks for matches while the line is typed, and keeps the line so.
  const typed = vimOf(ctx).options.incsearch ? modifiersFirst(commandLine) : commandLine;
  if (recordLast) registers.wasRecalled = false;
  let result: ExResult;
  try {
    result = runLine(commandLine, run, false);
  } finally {
    // While it runs `@:` is the one before it still, and stays that when it was used.
    if (recordLast && (!run.unfinished || run.isKept) && !registers.wasRecalled) registers.setLastCommand(typed.endsWith("'<,'>") ? commandLine : typed);
    // It is that already when the line has waited.
    else if (ctx.goesOn && (run.unfinished || registers.wasRecalled)) registers.setLastCommand(run.lastCommand);
  }
  const { starts } = run;
  // Typing begins when the whole line has run, what waits for the clipboard too.
  if (starts && !result.stopped && !ctx.waits((before) => { before(); beginTyping(ctx, starts); })) beginTyping(ctx, starts);
  run.starts = undefined;
  if (ctx.measures && vimOf(ctx).desiredCol === null && view.state.doc === doc && view.state.selection.main.head === head) {
    view.dispatch({ effects: vimStateEffect.of({ desiredCol: columnAtPrompt(view.state, head) }) });
  }
  if (result.stopped) return result;
  if (ctx.isAborted?.()) return cutShort(ctx);
  if (result.asks !== undefined) {
    view.dispatch({ effects: vimStateEffect.of({ pending: { ...createEmptyPending(), waitingFor: 'swap-range', asked: result.asks } }) });
    return setExMessage(view, 'Backwards range given, OK to swap (y/n)?', false);
  }
  if (run.printed.length === 0) return result;
  const { message } = vimOf(ctx);
  const end = result.isError && result.message ? [result.message] : message && message !== run.before && isPassed(message) ? [message.text] : [];
  const said = setExMessage(view, [...run.printed, ...end].join('\n'), result.isError);
  run.told = vimOf(ctx).message;
  // A command that beeped is no less so for what others printed.
  return result.beeped ? { ...said, ok: false, beeped: true } : said;
}

function runLine(line: string, run: ExRun, inGlobal: boolean): ExResult {
  const { ctx } = run;
  let result = DONE;
  let grouped = false;
  let beeped = false;
  const { wrapped } = run;
  try {
    for (let rest: string | null = line; rest !== null;) {
      if (ctx.isAborted?.()) return cutShort(ctx);
      rest = modifiersFirst(rest);
      run.line = rest;
      run.wrapped = undefined;
      const printed = run.printed.length;
      const step = runCommand(rest, run, inGlobal, (next) => {
        run.followed = next !== null;
        if (next === null || grouped || inGlobal) return;
        grouped = true;
        beginUndoGroup(ctx.view);
      });
      const { whole, ...ended } = step.result;
      result = ended;
      rest = whole ? null : step.next;
      run.wanted = vimOf(ctx).desiredCol ?? run.wanted;
      // A search took the caret along, and with it the column wanted next.
      if (run.searched && vimOf(ctx).desiredCol !== null) ctx.view.dispatch({ effects: vimStateEffect.of({ desiredCol: null }) });
      const now = vimOf(ctx).message;
      if (run.wrapped && run.printed.length === printed && staysAfter(run.wrapped, now === run.before ? null : now)) ctx.view.dispatch({ effects: vimStateEffect.of({ message: run.wrapped }) });
      const { message } = vimOf(ctx);
      if (message && isPassed(message) && message === run.told && run.printed.length > printed) {
        ctx.view.dispatch({ effects: vimStateEffect.of({ message: null }) });
        run.told = null;
      } else if (message !== run.told && run.told && (isPassed(run.told) || run.printed.at(-1) === run.told.text) && staysAfter(run.told, message)) ctx.view.dispatch({ effects: vimStateEffect.of({ message: run.told }) });
      if (result.ok) keepMessage(run, inGlobal);
      const { confirmSub } = vimOf(ctx);
      if (confirmSub && (rest !== null || run.starts)) {
        ctx.view.dispatch({ effects: vimStateEffect.of({ confirmSub: { ...confirmSub, after: leftOver(run, rest) } }) });
        return result;
      }
      if (!result.ok && !result.beeped && !inGlobal && rest?.trim()) run.unfinished = true;
      if (result.stopped || result.asks !== undefined || (!result.ok && !result.beeped && !run.quiet)) return result;
      beeped ||= !!result.beeped;
      const left = leftOver({ ...run }, rest);
      // Behind `:g` a put from the clipboard has nothing after it.
      if (rest !== null && !inGlobal && ctx.leavesFor(() => [left], run)) {
        run.starts = undefined;
        return result;
      }
    }
  } finally {
    if (grouped) endUndoGroup(ctx.view);
    // Of the range of a `:g` it is told once its lines are done.
    if (inGlobal) run.wrapped = wrapped;
  }
  if (ctx.isAborted?.()) return cutShort(ctx);
  return beeped ? { ...result, ok: false, beeped } : result;
}

/** What of a line runs after a question or the clipboard, behind the `:startinsert` that has not begun yet. */
function leftOver(run: ExRun, rest: string | null): string {
  const { starts } = run;
  run.starts = undefined;
  return [starts && { i: 'star', R: 'startr', gR: 'startg' }[starts], rest].filter((part) => part !== undefined && part !== null).join('|');
}

/** A run that ended early, by a command (`:Formatted`) or without an end of its own, of which the engine tells. */
const cutShort = (ctx: ExExecutionContext): ExResult => ({ ...DONE, ok: !ctx.stopFailed?.(), stopped: true });

const COMMANDS: Record<string, (c: ExCall) => ExResult> = {
  '#': print,
  '&': substitute,
  '<': shift,
  '=': lineNumber,
  '>': shift,
  '@': runRegister,
  '~': substitute,
  Print: print,
  ascii: (c) => { sayCharacter(c.view, 'a'); return DONE; },
  center: align,
  changes: showPlaces,
  clearjumps: (c) => { c.view.dispatch({ effects: vimStateEffect.of({ jumplist: [], jumpIndex: 0 }) }); return DONE; },
  copy: moveOrCopy,
  delete: deleteOrYank,
  delmarks: deleteMarks,
  display: showRegisters,
  earlier: timeCommand,
  global: runGlobal,
  goto: goToByte,
  history: showHistory,
  iput: putLines,
  join: joinLines,
  jumps: showPlaces,
  k: setMark,
  later: timeCommand,
  left: align,
  let: (c) => assign(c, setOptions),
  list: print,
  mark: setMark,
  marks: showMarks,
  move: moveOrCopy,
  nohlsearch: (c) => { c.view.dispatch({ effects: vimStateEffect.of({ search: { ...vimOf(c).search, hlActive: false } }) }); return DONE; },
  normal: typeNormal,
  number: print,
  print,
  put: putLines,
  redo: redoCommand,
  registers: showRegisters,
  retab,
  right: align,
  set: setOptions,
  setglobal: setOptions,
  setlocal: setOptions,
  smagic: substitute,
  snomagic: substitute,
  sort: sortLines,
  startgreplace: startInsert,
  startinsert: startInsert,
  startreplace: startInsert,
  stopinsert: stopInsert,
  substitute,
  t: moveOrCopy,
  undo: undoCommand,
  undolist: undoList,
  uniq: uniqueLines,
  vglobal: runGlobal,
  yank: deleteOrYank,
  z: printScreen,
};

interface Step { result: ExResult; next: string | null }

/** Runs the first command of `text`. `before` learns whether one follows it. */
function runCommand(text: string, run: ExRun, inGlobal: boolean, before: (next: string | null) => void): Step {
  const { ctx } = run;
  const { view, registers } = ctx;
  const start = text.replace(/^[\s:]+/, '');
  const verbose = readName(skipRange(start));
  const modifier = verbose?.name === 'verbose' ? verbose : readName(start);
  if (modifier?.takes.includes('m')) return runModified(modifier, run, inGlobal, before);

  const { doc, selection } = view.state;
  let { head } = selection.main;
  let line = doc.lineAt(head).number;
  const named = skipRange(start);
  const range = parseExRange(start, doc, line, view.state.field(vimStateField), registers.searchPattern, false, countsOf(readName(named)));
  if (range.searched) noteSearch(ctx, range.searched);
  for (const pattern of range.patterns) rememberPattern(ctx, run, pattern);
  if (range.wrapped) run.wrapped = wrapNote(range.wrapped);
  run.searched = !!range.searched && !range.error;
  if (range.caretLine !== line) {
    // After `;` the command itself starts from there.
    placeCaret(view, placeAt(doc, range.caretLine, head - doc.line(line).from), { desiredCol: desiredColumn(view.state, head) });
    ({ head } = view.state.selection.main);
    line = range.caretLine;
  }
  if (range.error) return { result: range.error === INVALID_RANGE && !range.misplaced ? refuse(run, inGlobal, range.error) : setExMessage(view, asTyped(range.error, registers), true), next: null };

  const behind = range.rest.replace(/^[\s:]+/, '');
  const found = range.given > 0 ? named : behind;
  const nothing = /^(?:$|[|"])/;
  const typed = nothing.test(behind) || nothing.test(found) ? behind : found;
  if (typed === '' || typed.startsWith('"')) {
    if (range.endLine < 0) return { result: refuse(run, inGlobal, INVALID_RANGE), next: null };
    before(null);
    // The range `:` begins with in visual mode does nothing by itself.
    if (range.given === 0 || /^'<,'>\s*$/.test(start)) return { result: DONE, next: null };
    const call = callOf({ name: '', bang: false, rest: '' }, '', run, range, { inGlobal, head, line });
    return { result: goToLine({ ...call, last: Math.max(1, Math.min(doc.lines, range.endLine)) }), next: null };
  }
  if (typed.startsWith('|')) {
    // With a `|` behind it a range by itself prints its lines, and so does none.
    const next = typed.slice(1);
    const printing = readName('p')!;
    const refusal = range.endLine < range.startLine || isOutside(printing, range, doc.lines) ? INVALID_RANGE : null;
    if (refusal) return { result: refuse(run, inGlobal, refusal), next };
    before(next);
    return { result: runKnown(printing, '', run, range, { inGlobal, head, line }), next };
  }
  const name = readName(typed);
  // Behind such a muddle vim takes `:s` for `:&`.
  if (typed !== behind && !behind.startsWith('s') && /^(?:substitute|smagic|snomagic)$/.test(name?.name ?? '')) name!.name = '&';
  // Refused before what follows is looked at: the whole line counts as tried.
  const unknown = `E492: Not an editor command: ${(ctx.sourced ? run.line : start).replace(/[ \t]+$/, '')}`;
  const there = !!name && (name.name !== null || !!handlerOf(name, ctx) || !!mapCommandNamed(name.typed) || FOR_ALL.test(name.typed));
  let refusal = there ? refused(name, range) : name ? null : unknown;
  if (!refusal && range.endLine < range.startLine) {
    if (inGlobal || ctx.backwards === 'refuse') refusal = INVALID_RANGE;
    else if (ctx.backwards === 'ask' && !run.silent && there) {
      return { result: { ...DONE, asks: `${range.startLine},${range.endLine < 0 ? 0 : ''}${range.endLine}${typed}` }, next: null };
    } else [range.startLine, range.endLine] = [range.endLine, range.startLine];
  }
  if (!refusal && there && isOutside(name, range, doc.lines)) refusal = INVALID_RANGE;
  if (!name || refusal) return { result: refusal === unknown ? setExMessage(view, unknown, true) : refuse(run, inGlobal, refusal!), next: null };
  const { args, next } = splitArgs(name, vimOf(ctx).options.magic);
  before(next);
  const result = name.name === null
    ? runOther(name, args, run, range, inGlobal)
    : runKnown(name, args, run, range, { inGlobal, head, line });
  return result ? { result, next } : { result: setExMessage(view, unknown, true), next: null };
}

/** Whether a range takes in lines that are not there. */
const isOutside = ({ takes }: ExName, { startLine, endLine }: ParsedExRange, lines: number): boolean => startLine < 0 || (endLine > lines && !takes.includes('n'));

/** Why a command does not run as it was called, before its arguments are read. */
function refused({ name, typed, takes, bang }: ExName, range: ParsedExRange): string | null {
  if (range.given > 0 && (name === null ? mapCommandNamed(typed) || FOR_ALL.test(typed) : !takes.includes('%'))) return NO_RANGE;
  return name !== null && bang && !takes.includes('!') ? 'E477: No ! allowed' : null;
}

interface Place { inGlobal: boolean; head: number; line: number }

function callOf({ name, bang, rest }: { name: string; bang: boolean; rest: string }, args: string, run: ExRun, range: ParsedExRange, place: Place): ExCall {
  const { ctx } = run;
  return {
    run, ctx, view: ctx.view, registers: ctx.registers, name, bang, args: args.replace(/^[ \t]+|[ \t]+$/g, ''), rest: rest.replace(/^[ \t]+/, ''), register: null, count: null, flags: '',
    given: range.given, first: range.startLine, last: range.endLine, doc: ctx.view.state.doc, ...place,
  };
}

/** Runs a command. One may search every line it was given, and a pattern that takes too long ends it there. */
function runs(c: ExCall): ExResult {
  try {
    return COMMANDS[c.name]!(c);
  } catch (e) {
    if (!(e instanceof PatternError)) throw e;
    return setExMessage(c.view, e.message, true);
  }
}

/** Reads what a command takes, says what is wrong with it, and runs it. */
function runKnown({ name, takes, bang, rest, flags = '' }: ExName, args: string, run: ExRun, range: ParsedExRange, place: Place): ExResult {
  const { view } = run.ctx;
  const c = { ...callOf({ name: name!, bang, rest }, args, run, range, place), flags };
  const fail = (text: string) => refuse(run, place.inGlobal, text);
  if (range.given === 0 && takes.includes('a')) [c.first, c.last] = [1, c.doc.lines];
  if (!takes.includes('0')) [c.first, c.last] = [Math.max(1, c.first), Math.max(1, c.last)];

  if (/[bxs]/.test(takes)) {
    // Text for the command to read itself: `:norm` takes the blanks at its end too, and so does `:s/a/b ` without its last `/`.
    c.args = takes.includes('b') ? rest.replace(/^[ \t]+/, '') : takes.includes('s') ? args : c.args;
    return runs(c);
  }
  let left = c.args;
  if (name === '<' || name === '>') {
    const more = /^[<>]*/.exec(left)![0];
    left = left.slice(more.length).trimStart();
    c.args = more;
  }
  // Only a put reads the registers that vim writes itself.
  if (takes.includes('r') && left && !(takes.includes('c') && /^\d/.test(left)) && (/^[a-zA-Z0-9"\-+*_]/.test(left) || (!takes.includes('c') && /^[.:/=%#]/.test(left)))) {
    c.register = left[0]!;
    left = left.slice(1).trimStart();
    if (c.register === '=') return runs({ ...c, args: left });
  }
  const digits = takes.includes('c') ? /^\d+/.exec(left)?.[0] : undefined;
  if (digits !== undefined) {
    c.count = Number(digits);
    left = left.slice(digits.length).trimStart();
    if (c.count === 0 && name !== 'undo') return fail('E939: Positive count required');
    if (takes.includes('%') && !takes.includes('n')) [c.first, c.last] = [c.last, Math.min(c.doc.lines, c.last + c.count - 1)];
  }
  if (takes.includes('f')) {
    c.flags = /^[pl#]*/.exec(left)![0];
    left = left.slice(c.flags.length).trimStart();
  }
  if (left) return fail(`E488: Trailing characters: ${left}`);
  const result = runs(c);
  if (c.flags && result.ok && COMMANDS[name!] !== print) {
    const { doc, selection } = view.state;
    keepMessage(run);
    const { number } = doc.lineAt(selection.main.head);
    printLines(c, number, number, c.flags);
  }
  return result;
}

/** `:silent`, `:keepjumps` and their like: another command with a rule of its own. */
function runModified({ name, typed, bang, rest }: ExName, run: ExRun, inGlobal: boolean, before: (next: string | null) => void): Step {
  const { ctx } = run;
  const { view, registers } = ctx;
  const vim = view.state.field(vimStateField);
  const [search, shown, printed] = [registers.searchPattern, registers.get('/')?.text, run.printed.length];
  const { quiet, silent } = run;
  run.quiet = quiet || (name === 'silent' && bang);
  run.silent = silent || name === 'silent';
  if (name === 'keepjumps') view.dispatch({ effects: vimStateEffect.of({ keepsJumps: true }) });
  if (name === 'lockmarks') view.dispatch({ effects: vimStateEffect.of({ locksMarks: true }) });
  const { keepsPatterns } = run;
  const restores = () => {
    registers.setLastSearch(search, shown);
    const { search: now } = view.state.field(vimStateField);
    view.dispatch({ effects: vimStateEffect.of({ search: { ...now, pattern: vim.search.pattern, byWord: vim.search.byWord }, lastSubstitute: vim.lastSubstitute }) });
  };
  if (name === 'keeppatterns') run.keepsPatterns = restores;
  const { result, next } = runCommand(rest, run, inGlobal, before);
  const keptPatterns = run.keepsPatterns === restores;
  if (name === 'keeppatterns') run.keepsPatterns = keepsPatterns;
  if (name === 'keepjumps') view.dispatch({ effects: vimStateEffect.of({ keepsJumps: vim.keepsJumps }) });
  if (name === 'lockmarks') view.dispatch({ effects: vimStateEffect.of({ locksMarks: vim.locksMarks }) });
  [run.quiet, run.silent] = [quiet, silent];
  if (result.asks !== undefined) return { result: { ...result, asks: `${typed} ${result.asks}` }, next };
  const after = view.state.field(vimStateField);
  if (name === 'silent') {
    run.printed.length = printed;
    run.wrapped = undefined;
    // `:norm` goes over an error, which is told all the same.
    const { message } = after;
    if (bang || !(result.isError || (message !== vim.message && message?.isError))) {
      run.told = null;
      view.dispatch({ effects: vimStateEffect.of({ message: null }) });
      return { result: result.stopped ? result : { ...DONE, ok: bang || result.ok, ...(!bang && result.beeped ? { beeped: true } : {}), ...(result.whole ? { whole: true } : {}) }, next };
    }
  } else if (keptPatterns) restores();
  return { result, next };
}

function showRegisters(c: ExCall): ExResult {
  return show(c, [c.registers.formatDisplay(c.args, c.run.lastCommand, columnsOf(c.view, vimOf(c).defaultColumns))]);
}

function setOptions(c: ExCall): ExResult {
  const { view, args } = c;
  const { desiredCol } = vimOf(c);
  const said = c.ctx.callbacks?.onExSet?.(view, args) ?? {};
  if (!said.isError && desiredCol !== Infinity && movesText(args)) view.dispatch({ effects: vimStateEffect.of({ desiredCol: null }) });
  show(c, said.above ?? []);
  return byApp(view, said);
}

const byApp = (view: EditorView, { message = null, isError = false }: SaidByApp): ExResult => (message ? setExMessage(view, message, isError) : { ok: !isError, message: null, isError });

/** `:norm`: types keys, on each line when lines are given. */
function typeNormal(c: ExCall): ExResult {
  const { ctx, view, args, inGlobal } = c;
  if (!args) return refuse(c.run, inGlobal, 'E471: Argument required');
  if (ctx.isAborted?.()) return cutShort(ctx);
  if (normalDepth >= MAX_NORMAL_DEPTH) {
    // Where errors end nothing there would be no end to it.
    if (c.run.quiet) ctx.abortExecution?.();
    return setExMessage(view, TOO_DEEP, true);
  }
  const groupUndo = !inGlobal && normalDepth === 0;
  // `:startinsert!` left the caret behind the line, where no command of normal mode begins.
  if (c.run.starts) placeCaret(view, view.state.selection.main.head, { desiredCol: vimOf(c).desiredCol });
  normalDepth++;
  try {
    if (normalDepth === 1) ctx.callbacks?.onNormalRunning?.(true);
    ctx.setBatchRunning?.(1);
    if (groupUndo) beginUndoGroup(view);
    if (c.given === 0) {
      const { head } = view.state.selection.main;
      // Where the caret has not moved since, the column is the one from the prompt.
      if (ctx.measures && head === c.run.from && vimOf(c).desiredCol === null) view.dispatch({ effects: vimStateEffect.of({ desiredCol: columnAtPrompt(view.state, head) }) });
      ctx.runNormalKeys(args, !c.bang, !!c.run.quiet);
    } else {
      for (let n = c.first; n <= c.last && !ctx.isAborted?.(); n++) {
        // Once there are fewer lines, the rest of the times it is the last one.
        const { doc, selection } = view.state;
        const { from } = doc.line(Math.min(n, doc.lines));
        // A `:startinsert` in front has set the column, and with `!` left it open.
        const before = n === c.first && c.run.searched ? null : !inGlobal && !c.run.starts && n === c.first ? desiredColumn(view.state, selection.main.head) : vimOf(c).desiredCol;
        placeCaret(view, from, { desiredCol: before ?? wantedCol(view.state, from) });
        ctx.runNormalKeys(args, !c.bang, !!c.run.quiet);
      }
    }
  } finally {
    // Before the step that may fail: this count is of all editors, and would stay up.
    normalDepth--;
    if (normalDepth === 0) ctx.callbacks?.onNormalRunning?.(false);
    ctx.setBatchRunning?.(-1);
    if (groupUndo) endUndoGroup(view);
  }
  c.run.searched = false;
  // The keys leave the column they ended in, also to the next line of a `:g`.
  view.dispatch({ effects: vimStateEffect.of({ desiredCol: desiredColumn(view.state, view.state.selection.main.head) }) });
  return ctx.isAborted?.() ? cutShort(ctx) : DONE;
}

/** `:@a`: the lines of a register as commands, on the line given. */
function runRegister(c: ExCall): ExResult {
  const { view, registers, run } = c;
  const desiredCol = c.inGlobal ? vimOf(c).desiredCol : desiredColumn(view.state, view.state.selection.main.head);
  placeCaret(view, placeAt(c.doc, c.last, c.head - c.doc.line(c.line).from), { desiredCol }, !!run.starts);
  const name = charAt(c.args || '@', 0);
  const played = vimOf(c).macro.lastPlayedReg;
  const from = name === '@' ? played : name;
  if (from === null) return setExMessage(view, 'E748: No previously used register', true);
  if (!canPlay(from)) return setExMessage(view, `E354: Invalid register name: '${from}'`, true);
  view.dispatch({ effects: vimStateEffect.of({ macro: { ...vimOf(c).macro, lastPlayedReg: from } }) });
  const content = registers.get(playedAs(from));
  const text = from === ':' ? run.lastCommand || undefined : content?.text;
  if (text === undefined && from === ':') return setExMessage(view, 'E30: No previous command line', true);
  if (text === undefined && from === '.') return setExMessage(view, 'E29: No inserted text yet', true);
  if (from === '_') return DONE;
  // One that holds nothing beeps: only what stands behind `|` runs on, no other round of `2@:` and no key behind it.
  if (text === undefined) return { ...DONE, ok: false, beeped: true };
  if (from === ':') registers.wasRecalled = true;
  if (normalDepth >= MAX_NORMAL_DEPTH) return setExMessage(view, TOO_DEEP, true);
  normalDepth++;
  const { ctx, followed, goesOn } = run;
  run.ctx = { ...ctx, unseen: true, sourced: true };
  try {
    beginUndoGroup(view);
    // Vim puts an Enter behind the last line that has none.
    const keys = from === ':' ? [] : typedChars(content?.keys ?? text).concat(text.endsWith('\n') ? [] : '<C-j>').reverse();
    const next = () => typedLine(keys, ctx.histories, (register) => registers.get(register)?.text);
    for (let line = from === ':' ? text : next(); line !== null; line = next()) {
      run.goesOn = goesOn || (c.inGlobal && (followed || keys.length > 0));
      const result = run.runLine(line, run, c.inGlobal);
      run.isKept ||= !run.unfinished;
      run.unfinished = false;
      if (!result.ok || result.stopped || result.asks !== undefined) return result;
      // What stands behind a `:s///c` answers its question first.
      while (keys.length > 0 && vimOf(c).confirmSub) ctx.answer(keys.pop()!);
      const others = () => Array.from({ length: keys.length }, next).filter((other) => other !== null);
      if (!c.inGlobal && ctx.leavesFor(others, run)) return result;
    }
  } finally {
    // What stands behind it was not typed just now either.
    run.ctx = { ...ctx, unseen: true };
    run.goesOn = goesOn;
    normalDepth--;
    endUndoGroup(view);
  }
  return DONE;
}

function startInsert(c: ExCall): ExResult {
  const kind = c.name === 'startinsert' ? 'i' : c.name === 'startreplace' ? 'R' : 'gR';
  if (c.bang) placeCaret(c.view, c.view.state.doc.lineAt(c.head).to, {}, true);
  c.view.dispatch({ effects: vimStateEffect.of({ message: null, desiredCol: c.bang ? null : 0 }) });
  c.run.starts = kind;
  return DONE;
}

/** What `:startinsert` asked for. The line has run by now, so the keys of a `:norm` behind it were commands and no text. */
function beginTyping(ctx: ExExecutionContext, kind: NonNullable<ExRun['starts']>): void {
  const { view } = ctx;
  const { message, desiredCol, oneShotLine, visual, options } = vimOf(ctx);
  // A selection made by a `:norm` comes first.
  if (visual) return;
  const { head } = view.state.selection.main;
  const { from, to, number, text } = view.state.doc.lineAt(head);
  // After the last character when the column it keeps to lies further on, as behind `$`, or when i_CTRL-O stood there.
  const goesOn = oneShotLine === number;
  const beyond = desiredCol !== null && desiredCol > displayColOf(text, head - from, options.tabstop);
  if ((goesOn || beyond) && from + charEndAt(text, head - from) === to) placeCaret(view, to, {}, true);
  // It is no command for `.`, which inserts what was typed where the caret is then, or keeps what it had.
  enterInsertMode(view, vimOf(ctx), kind, 1, ['i']);
  // Where i_CTRL-O stood behind the text `<C-w>` stops at the last character, not behind it.
  const stop = goesOn && !beyond ? { firstStop: head } : {};
  // An arrow key goes on in the column kept: the first one, but for a `:startinsert!` or a `:norm` that set another.
  view.dispatch({ effects: vimStateEffect.of({ insertSession: { ...vimOf(ctx).insertSession!, ...stop, typed: true }, message, desiredCol: head === to ? null : desiredCol }) });
}

function stopInsert(c: ExCall): ExResult {
  const { insertSession, desiredCol } = vimOf(c);
  if (insertSession) c.view.dispatch({ effects: vimStateEffect.of({ mode: 'normal', insertSession: null }) });
  // `:startinsert!` left the caret behind the line, where only an insertion may have it.
  if (c.run.starts) placeCaret(c.view, c.view.state.selection.main.head, { desiredCol });
  c.run.starts = undefined;
  return DONE;
}

/** One note is all there is to save or to leave, so `:wa` is `:w`. */
const SAVE = /^(?:w|wr|wri|writ|write|up|upd|upda|updat|update|wa|wal|wall)$/;
const LEAVE = /^(?:q|qu|qui|quit|qa|qal|qall|quita|quital|quitall)$/;
/** These are for every note, so no lines go with them. */
const FOR_ALL = /^(?:wa|wal|wall|wqa|wqal|wqall|xa|xal|xall|qa|qal|qall|quita|quital|quitall)$/;
const TAKES_NO_NAME = /^(?:wa|wal|wall|xa|xal|xall|q|qu|qui|quit|qa|qal|qall|quita|quital|quitall)$/;
const SAVE_AND_LEAVE = /^(?:wq|wqa|wqal|wqall|x|xi|xit|xa|xal|xall|exi|exit)$/;

/** The app's command or the user's own of this name. */
function handlerOf({ typed, bang, rest }: Pick<ExName, 'typed' | 'bang' | 'rest'>, { customExCommands }: ExExecutionContext) {
  // A user command's name takes digits too: `:F2` names no command, not `:F` given 2 (vim 9.2).
  // The full name of one, then digits: the name ends there and the digits are its
  // arguments, so a range is refused first (E481), else they trail (E488), as in vim 9.2.
  if (/^[A-Z]/.test(typed) && !bang && /^\d/.test(rest)) return customExCommands?.get(typed);
  return customExCommands?.get(typed) ?? userCommandByPrefix(customExCommands, typed);
}

/** Mappings, the app's own commands, and what the app does for `:w` and `:q`. Null for a command nobody knows. */
function runOther({ typed: cmd, bang, rest }: ExName, rawArgs: string, run: ExRun, range: ParsedExRange, inGlobal: boolean): ExResult | null {
  const { ctx } = run;
  const { view, callbacks } = ctx;
  const args = rawArgs.trim();
  const spec = mapCommandNamed(cmd);
  if (spec) return byApp(view, callbacks?.onExMap?.(view, spec, cmd, bang, rawArgs) ?? {});

  const handler = handlerOf({ typed: cmd, bang, rest }, ctx);
  if (handler) {
    const res = handler({
      name: cmd,
      bang,
      // With no arguments taken, a `"` begins a comment (vim 9.2).
      args: args.startsWith('"') ? '' : args,
      hasRange: range.given > 0,
      startLine: range.startLine,
      endLine: range.endLine,
      view,
    });
    if (!res) return DONE;
    const shown = res.error ? setExMessage(view, res.error, true) : DONE;
    ctx.stopExecution?.(!!res.error);
    return { ...shown, stopped: true };
  }

  if (TAKES_NO_NAME.test(cmd) && /^[^"]/.test(args) && !(/^qu?i?t?$/.test(cmd) && /^\d+$/.test(args))) return refuse(run, inGlobal, `E488: Trailing characters: ${args}`);
  if (SAVE.test(cmd)) {
    const { doc } = view.state;
    if (range.given === 0) view.dispatch({ effects: vimStateEffect.of({ marks: { '[': { pos: 0 }, ']': { pos: doc.line(doc.lines).from } } }) });
    callbacks?.onWrite?.(args, bang);
    return DONE;
  }
  if (LEAVE.test(cmd)) callbacks?.onQuit?.(bang);
  else if (SAVE_AND_LEAVE.test(cmd)) callbacks?.onWriteQuit?.(args, bang);
  else return null;
  // The note is left: nothing that stands behind is done to it any more.
  ctx.stopExecution?.(false);
  return DONE;
}

/**
 * An app-defined command named as vim names a user command (a capital first
 * letter) by any prefix that only it has: `:F`, `:Form` for `:Formatted`.
 */
function userCommandByPrefix(commands: ReadonlyMap<string, ExCommandHandler> | undefined, cmd: string): ExCommandHandler | undefined {
  if (!commands || !/^[A-Z]/.test(cmd)) return undefined;
  const found = [...commands].filter(([name]) => name.startsWith(cmd));
  return found.length === 1 ? found[0]![1] : undefined;
}
