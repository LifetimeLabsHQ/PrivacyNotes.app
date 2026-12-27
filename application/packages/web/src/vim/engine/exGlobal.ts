import type { ChangeSpec } from '@codemirror/state';
import { DONE, noteJump, keptBy, lineStart, linesMessage, noteSearch, rememberPattern, setExMessage, vimOf, type ExCall, type ExResult } from './exCall';
import { markAt, noneLeft } from './lineChanges';
import { globalSubs, isPassed, NO_LETTERS, noLinesNote, NO_SUBSTITUTE, NO_SUCH_PATTERN, spelled, substitutedMessage } from './lineNotes';
import { patternEnd } from './exNames';
import { lineMatcher } from './exRange';
import { substituteOnLines } from './exSubstitute';
import { forCommand } from './search';
import { markLines, takeFirst } from './globalMarks';
import { desiredColumn, lineCaret } from './motions';
import { beginUndoGroup, endUndoGroup, vimStateEffect, vimStateField } from './state';
import { commitChange, placeCaret } from './undoStep';
import { hasNoLines } from './undoTree';

/** What `:g` runs begins without the `:lockmarks`, `:keepjumps` or `:keeppatterns` in front of the `:g`. */
function withoutModifiers<T>({ run, view }: ExCall, runs: () => T): T {
  const { keepsJumps, locksMarks } = view.state.field(vimStateField);
  // What the commands look for is the last pattern after that.
  run.keepsPatterns?.();
  run.keepsPatterns = undefined;
  if (!keepsJumps && !locksMarks) return runs();
  view.dispatch({ effects: vimStateEffect.of({ keepsJumps: false, locksMarks: false }) });
  try {
    return runs();
  } finally {
    view.dispatch({ effects: vimStateEffect.of({ keepsJumps, locksMarks }) });
  }
}

/** `:g` and `:v`: a command on every line with a match, or without one. */
export function runGlobal(c: ExCall): ExResult {
  const { ctx, view, doc, args, run } = c;
  const invert = c.name === 'vglobal' || c.bang;
  const delim = args[0];
  if (vimOf(c).globalMarks && (c.first > 1 || c.last < doc.lines)) return setExMessage(view, 'E147: Cannot do :global recursive with a range', true);
  if (!delim) return setExMessage(view, 'E148: Regular expression missing from :global', true);
  if (/[a-zA-Z]/.test(delim)) return setExMessage(view, NO_LETTERS, true);
  if (NO_SUCH_PATTERN.test(args)) return setExMessage(view, 'E10: \\ should be followed by /, ? or &', true);
  const again = delim === '\\' && /[/?&]/.test(args[1] ?? '');
  const end = again ? 1 : patternEnd(args, 1, delim, vimOf(c).options.magic);
  const typed = again ? '' : args.slice(1, end);
  const { lastSubstitute, search } = vimOf(c);
  const last = args[1] === '&' && again ? lastSubstitute : (again && search.own) || { pattern: c.registers.searchPattern, byWord: search.byWord, shown: undefined };
  const pattern = typed || last?.pattern || '';
  if (!pattern) return setExMessage(view, args[1] === '&' && again ? NO_SUBSTITUTE : 'E35: No previous regular expression', true);
  const byWord = !typed && last?.byWord === true;
  noteSearch(ctx, { pattern, byWord }, typed ? undefined : last?.shown);
  rememberPattern(ctx, run, typed);
  const shown = c.registers.get('/')?.text ?? pattern;
  // A later `&` looks for it too.
  view.dispatch({ effects: vimStateEffect.of({ lastSubstitute: { replacement: null, expanded: null, flags: '', ...lastSubstitute, pattern, byWord, shown } }) });
  const command = args.slice(end + 1);

  const matches = lineMatcher(pattern, forCommand(view.state, byWord));
  // Inside another `:g` it works on that one's line.
  if (vimOf(c).globalMarks) {
    if (matches(c.line) === invert) return DONE;
    placeCaret(view, doc.line(c.line).from, { desiredCol: vimOf(c).desiredCol });
    return withoutModifiers(c, () => run.runLine(command.trim() === '' ? 'p' : command, run, true));
  }
  const lines: number[] = [];
  for (let n = c.first; n <= c.last; n++) if (matches(n) !== invert) lines.push(n);
  if (lines.length === 0) return setExMessage(view, `${invert ? 'Pattern found in every line' : 'Pattern not found'}: ${spelled(shown, 0)}`, false);

  const confirmed = withoutModifiers(c, () => substituteOnLines(c, command, lines));
  if (confirmed) return confirmed;
  let wanted = ctx.measures ? null : desiredColumn(view.state, view.state.selection.main.head);
  noteJump(c);
  const quick = withoutModifiers(c, () => deleteAll(c, command, lines));
  if (quick) return quick;

  // The first error ends it, as in vim.
  let failed: string | null = null;
  let beeped = false;
  [globalSubs.count, globalSubs.lines, globalSubs.moved] = [0, 0, false];
  view.dispatch({ effects: vimStateEffect.of({ globalMarks: markLines(doc, lines), message: null }) });
  ctx.setBatchRunning?.(1);
  beginUndoGroup(view);
  try {
    for (let next = takeFirst(vimOf(c).globalMarks); next && failed === null && !ctx.isAborted?.(); next = takeFirst(vimOf(c).globalMarks)) {
      placeCaret(view, view.state.doc.lineAt(next.at).from, { globalMarks: next.rest, desiredCol: wanted });
      const result = withoutModifiers(c, () => run.runLine(command.trim() === '' ? 'p' : command, run, true));
      const { message } = vimOf(c);
      wanted = vimOf(c).desiredCol;
      beeped ||= !!result.beeped;
      if (!run.quiet && (result.isError || message?.isError)) failed = message?.text ?? '';
    }
  } finally {
    endUndoGroup(view);
    ctx.setBatchRunning?.(-1);
    view.dispatch({ effects: vimStateEffect.of({ globalMarks: null }) });
  }
  // A substitution takes the caret to the line's start, whatever came after it.
  if (globalSubs.moved) placeCaret(view, lineStart(view.state.doc, view.state.doc.lineAt(view.state.selection.main.head).number));
  view.dispatch({ effects: vimStateEffect.of({ desiredCol: desiredColumn(view.state, view.state.selection.main.head) }) });
  if (ctx.isAborted?.()) return DONE;
  const { message } = linesMessage(doc, view.state.doc);
  const stands = vimOf(c).message;
  const total = substitutedMessage(globalSubs.count, globalSubs.lines, false) ?? (stands && isPassed(stands) ? stands : message)?.text;
  const said = [failed, total].filter(Boolean).join('\n');
  const ended = said || failed !== null ? setExMessage(view, said, failed !== null) : DONE;
  // A beep on one line ends no other line, but what played the `:g`.
  return beeped ? { ...ended, ok: false, beeped } : ended;
}

/** `:g/pattern/d` in one change, which a long note needs. */
function deleteAll(c: ExCall, command: string, lines: number[]): ExResult | null {
  const { view, doc } = c;
  const [, register] = /^\s*d(?:e|el|ele|elet|elete)?(?:\s+([a-z"_]))?\s*$/.exec(command) ?? [null, null];
  if (register === null || hasNoLines(view.state)) return null;
  for (const n of lines.slice(-9)) c.registers.recordDelete(`${doc.line(n).text}\n`, 'linewise', register ?? null);
  const changes: ChangeSpec[] = [];
  for (let i = 0; i < lines.length; i++) {
    const first = lines[i]!;
    while (lines[i + 1] === lines[i]! + 1) i++;
    const last = lines[i]!;
    if (last < doc.lines) changes.push({ from: doc.line(first).from, to: doc.line(last + 1).from });
    else changes.push({ from: Math.max(0, doc.line(first).from - 1), to: doc.length });
  }
  const start = lineCaret(view.state, lines[0]!, keptBy(c).kept);
  const saved = lines.flatMap((n, i) => (i === doc.lines - 1 ? noneLeft(1) : [{ first: n - i, countA: 1, countB: 0 }]));
  commitChange(view, 'ex-delete', { changes, lines: saved, start });
  const after = view.state.doc;
  const line = Math.max(1, Math.min(after.lines, lines.at(-1)! - lines.length + 1));
  const mark = markAt(after, { line: lines.at(-1)! - lines.length + 1, col: 0 });
  const { message } = lines.length === doc.lines ? { message: noLinesNote() } : linesMessage(doc, after);
  placeCaret(view, lineStart(after, line), { message, marks: { '[': mark, ']': mark, '.': mark } });
  return { ok: true, message: message?.text ?? null, isError: false };
}
