// Pure rewrites of a note body's task lines; the writes that store them are in noteWrites.ts.
import { escapeMarkdownText, guardMarkdownLineStart } from '../markdownEscape';
import {
  extractTaskReminder,
  formatTaskReminderSpec,
  sameTaskSource,
  taskBreak,
  taskLineReminder,
  type TaskSource,
  moveTaskReminderToDay,
  nextTaskReminder,
  replaceTaskReminderInText,
  type TaskReminder,
} from '../taskReminderSyntax';
import { editAlignedTask } from './aligned';
import { formatTaskDoneSpec, replaceTaskDoneInText, taskDoneNow, type TaskDone } from '../taskDoneSyntax';
import { replaceTaskPriorityInText, type TaskPriority } from '../taskPrioritySyntax';
import type { TaskItem } from './extract';
import { mapTaskLists, matchTask, outsideFences, QUOTE_PREFIX, taskText, type TaskNode } from './taskLines';
import {
  appendTaskToBody,
  groupTaskInBody,
  hasUngroupedStatusTasks,
  moveTaskToGroupEdgeInLines,
  pruneEmptyCompletedFolds,
  sortGroupedCompletedFolds,
  unwrapTaskOnlyCompletedFolds,
} from './completedFolds';
import { syncKanbanTaskInBody, type CardInsertion } from './kanbanSync';

function rewriteAligned(body: string, lineIdx: number, text: string, item: number, edit: Parameters<typeof editAlignedTask>[3]): string | null {
  const lines = body.split(/\r?\n/);
  if (!outsideFences(lines)[lineIdx]) return null;
  const next = editAlignedTask(lines[lineIdx]!, item, text, edit);
  if (next === null) return null;
  lines[lineIdx] = next;
  return lines.join('\n');
}

function beforeBreak(text: string, change: (text: string) => string): string {
  const end = taskBreak(text);
  return change(text.slice(0, text.length - end.length)) + end;
}

function replaceContinuation(line: string, reminder: TaskReminder | null): string {
  const content = line.replace(QUOTE_PREFIX, '').trimStart();
  return line.slice(0, line.length - content.length) + beforeBreak(content, (s) => replaceTaskReminderInText(s, reminder));
}

/**
 * Flip one task line, stamping `done` as `:done[...]` when ticking and taking it
 * off when unticking. Null when the line no longer holds `text` (the note was
 * edited, here or on another device, between render and click).
 */
export function setTaskCheckedInBody(
  body: string,
  lineIdx: number,
  checked: boolean,
  text: string,
  done: TaskDone | null = taskDoneNow(),
  source?: TaskSource,
): string | null {
  if (source?.item !== undefined) return rewriteAligned(body, lineIdx, text, source.item, {
    kind: 'check', checked, done: done && formatTaskDoneSpec(done),
  });
  const lines = body.split(/\r?\n/);
  const line = lines[lineIdx];
  const prose = outsideFences(lines);
  if (line == null || !prose[lineIdx]) return null;
  const m = matchTask(line);
  if (!m || taskText(m[4]) !== text) return null;
  if (source && !sameTaskSource(source, taskLineReminder(lines, prose, lineIdx, m).source)) return null;
  const [, indent, marker, , rest] = m;
  const stamped = beforeBreak(rest ?? '', (s) => replaceTaskDoneInText(s, checked ? done : null));
  lines[lineIdx] = `${m.quote}${indent}${marker} [${checked ? 'x' : ' '}]${stamped ? ' ' + stamped : ''}`;
  return lines.join('\n');
}

/**
 * Whether "Uncheck all items" has work to do in this body: more than one task
 * line, and at least one of them checked. A note with a single task gets no
 * row, because its own checkbox already does the job.
 */
export function canUncheckAllTasks(body: string): boolean {
  let tasks = 0;
  let checked = false;
  const lines = body.split(/\r?\n/);
  const prose = outsideFences(lines);
  for (const [i, line] of lines.entries()) {
    const m = prose[i] ? matchTask(line) : null;
    if (!m) continue;
    tasks++;
    if (m[3] !== ' ') checked = true;
  }
  return tasks > 1 && checked;
}

/** The body with every task line unchecked and its done stamp taken off;
 *  other lines are left as they are. Any task-only Completed fold is unwrapped
 *  back into the list above it so no Completed section is left full of open tasks. */
export function uncheckAllTasksInBody(body: string): string {
  const lines = body.split(/\r?\n/);
  const prose = outsideFences(lines);
  const unchecked = lines
    .map((line, i) => {
      const m = prose[i] ? matchTask(line) : null;
      if (!m || m[3] === ' ') return line;
      const [, indent, marker, , rest] = m;
      return `${m.quote}${indent}${marker} [ ] ${replaceTaskDoneInText(rest ?? '', null)}`.replace(/\s+$/, '');
    })
    .join('\n');
  return unwrapTaskOnlyCompletedFolds(unchecked);
}

/** How many task lines a body holds, and how many of them are checked. */
export function countTasks(body: string): { done: number; total: number } {
  let done = 0;
  let total = 0;
  const lines = body.split(/\r?\n/);
  const prose = outsideFences(lines);
  for (const [i, line] of lines.entries()) {
    if (!prose[i]) continue;
    const m = matchTask(line);
    if (!m) continue;
    total++;
    if (m[3] !== ' ') done++;
  }
  return { done, total };
}

/**
 * The body with every checked task removed, together with what hangs under it:
 * a checked parent takes its sub-tasks along, so nothing is left behind one
 * level up. Unchecked tasks keep their order. Any Completed fold left empty
 * after its checked items are deleted is pruned too.
 */
export function deleteCheckedTasksInBody(body: string): string {
  return pruneEmptyCompletedFolds(mapTaskLists(body, (items) => items.filter((it) => !it.checked)));
}

/** The body with each task list in the order open first, checked after, and
 *  otherwise unchanged. With `groupChecked`, checked top-level items move into
 *  a single collapsible Completed fold (`> [!fold|completed]+ Completed`) at
 *  the bottom of the container and unchecked items inside one move back out. */
export function sortTasksByStatusInBody(
  body: string,
  groupChecked = false,
  completedTitle = 'Completed',
): string {
  const sorted = mapTaskLists(body, (items) => [
    ...items.filter((it) => !it.checked),
    ...items.filter((it) => it.checked),
  ]);
  return groupChecked ? sortGroupedCompletedFolds(sorted, completedTitle) : sorted;
}

/** Whether "Delete checked items" has work to do: one checked task is enough. */
export function canDeleteCheckedTasks(body: string): boolean {
  return countTasks(body).done > 0;
}

/** Whether "Sort items by status" would change anything: some list holds an
 *  open task below a checked one, or (when `groupChecked` is on) a top-level
 *  checked task sits outside a Completed fold or an open task sits inside one. */
export function canSortTasksByStatus(body: string, groupChecked = false): boolean {
  let unsorted = false;
  mapTaskLists(body, (items) => {
    let seenChecked = false;
    for (const it of items) {
      if (it.checked) seenChecked = true;
      else if (seenChecked) unsorted = true;
    }
    return items;
  });
  if (unsorted) return true;
  if (!groupChecked) return false;
  return hasUngroupedStatusTasks(body);
}

/**
 * Move the item whose head is `lineIdx` to just after its list's last open
 * sibling: a task just checked lands atop the checked ones, one unchecked at the
 * end of the open ones, the move the editor makes (moveTaskToGroupEdge in
 * editorTasks.ts).
 */
export function moveTaskToGroupEdgeInBody(body: string, lineIdx: number): string {
  return moveTaskToGroupEdgeInLines(body.split(/\r?\n/), 0, lineIdx).join('\n');
}

/** The empty first task a new task list holds in the formatted editor. */
const EMPTY_TASK = /^(\s*)[-*+]\s+\[ \]\s*(?:&nbsp;)?\s*$/;
/** The empty paragraphs the formatted editor keeps at the end of a body. */
const TRAILING_BLANKS = /(?:\n+&nbsp;)+\s*$/;

/**
 * Add lines to a body's end, as tasks after the last task line or as one
 * paragraph; a new list's empty task takes the first line. Pure, for the switcher's
 * ">>". Tested in
 */
export function appendLinesToBody(
  body: string,
  lines: string[],
  asTasks: boolean,
  opts?: { rawMarkdown?: boolean },
): string {
  // Typed text, so it shows as typed: "5*3*2" stays a sum, "[[x]]" text, as
  // the editor escapes what is typed in it. Pre-formatted lines from
  // `quickAddToCheckboxLine` already escaped their text and carry `:p` / `:remind`.
  const clean = lines
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => (opts?.rawMarkdown ? l : guardMarkdownLineStart(escapeMarkdownText(l))));
  if (!clean.length) return body;
  const tail = body.match(TRAILING_BLANKS)?.[0] ?? '';
  let out = body.slice(0, body.length - tail.length).replace(/\s+$/, '');
  if (!asTasks) {
    const para = clean.join(' ');
    out = out ? `${out}\n\n${para}` : para;
  } else {
    let todo = clean;
    if (EMPTY_TASK.test(out) && !out.includes('\n')) {
      out = `- [ ] ${todo[0]}`;
      todo = todo.slice(1);
    }
    for (const line of todo) out = appendTaskToBody(out, line).replace(/\s+$/, '');
  }
  return tail ? `${out}${tail.replace(/\s+$/, '')}` : `${out}\n`;
}

/**
 * Rewrite one task line's reminder token in a Markdown body. Returns the new
 * body, or null if `lineIdx` no longer holds the task `text`.
 */
export function setTaskReminderInBody(
  body: string,
  lineIdx: number,
  expectedText: string,
  reminder: TaskReminder | null,
  source?: TaskSource,
): string | null {
  if (source?.item !== undefined) return rewriteAligned(body, lineIdx, expectedText, source.item, {
    kind: 'reminder', value: reminder && formatTaskReminderSpec(reminder),
  });
  const lines = body.split(/\r?\n/);
  const line = lines[lineIdx];
  const prose = outsideFences(lines);
  if (line == null || !prose[lineIdx]) return null;
  const m = matchTask(line);
  if (!m || taskText(m[4]) !== expectedText) return null;
  const found = taskLineReminder(lines, prose, lineIdx, m);
  if (source && !sameTaskSource(source, found.source)) return null;
  if (found.source) {
    const at = found.source.line;
    lines[at] = replaceContinuation(lines[at]!, reminder);
    return lines.join('\n');
  }
  const [, indent, marker, box, rest] = m;
  const nextRest = beforeBreak(rest ?? '', (s) => replaceTaskReminderInText(s, reminder));
  lines[lineIdx] = `${m.quote}${indent}${marker} [${box}]${nextRest ? ' ' + nextRest : ''}`;
  return lines.join('\n');
}

/**
 * Tick a repeating task: the item becomes `[x]` without its `:remind[...]` (so the
 * history entry never rings or repeats the series) and with `done` as `:done[...]`;
 * a fresh `[ ]` copy above it takes the next reminder, its sub-tasks reset. With
 * `sinkChecked` the done copy then sinks to the top of the done group.
 */
export function completeRepeatingTaskInBody(
  body: string,
  lineIdx: number,
  expectedText: string,
  todayIso: string,
  sinkChecked = false,
  done: TaskDone | null = taskDoneNow(),
  groupChecked = false,
  completedTitle = 'Completed',
  source?: TaskSource,
  inserted?: CardInsertion,
): string | null {
  const lines = body.split(/\r?\n/);
  const line = lines[lineIdx];
  const prose = outsideFences(lines);
  if (line == null || !prose[lineIdx]) return null;
  if (source?.item !== undefined) {
    const current = extractTaskReminder(expectedText);
    const next = current && nextTaskReminder(current, todayIso);
    return next ? rewriteAligned(body, lineIdx, expectedText, source.item, {
      kind: 'check', checked: true, done: done && formatTaskDoneSpec(done), next: formatTaskReminderSpec(next),
    }) : null;
  }
  const m = matchTask(line);
  if (!m || taskText(m[4]) !== expectedText) return null;
  const { reminder: current, source: continuation } = taskLineReminder(lines, prose, lineIdx, m);
  if (source && !sameTaskSource(source, continuation)) return null;
  if (!current?.repeat) return null;
  const next = nextTaskReminder(current, todayIso);
  if (!next) return null;

  let changed = false;
  let spawnedDoneLine = -1;
  const out = mapTaskLists(body, (items) => {
    const self = items.findIndex((it) => it.line === lineIdx);
    if (self < 0) return items;
    const orig = items[self]!;
    const headMatch = matchTask(orig.head);
    if (!headMatch) return items;
    const [, indent, marker, , rest] = headMatch;
    const head = (checked: boolean) => {
      const text = beforeBreak(rest ?? '', (s) => {
        const updated = continuation ? s : replaceTaskReminderInText(s, checked ? null : next);
        return replaceTaskDoneInText(updated, checked ? done : null);
      });
      return `${headMatch.quote}${indent}${marker} [${checked ? 'x' : ' '}]${text ? ' ' + text : ''}`;
    };
    const nextRest = orig.rest.length ? uncheckAllTasksInBody(orig.rest.join('\n')).split('\n') : [];
    const doneRest = orig.rest.slice();
    if (continuation) {
      const at = continuation.line - lineIdx - 1;
      nextRest[at] = replaceContinuation(nextRest[at]!, next);
      doneRest[at] = replaceContinuation(doneRest[at]!, null);
    }
    const doneNode: TaskNode = { ...orig, head: head(true), rest: doneRest, checked: true };
    const nextNode: TaskNode = { ...orig, head: head(false), rest: nextRest, checked: false };
    changed = true;

    const others = items.slice();
    others.splice(self, 1, nextNode, doneNode);
    spawnedDoneLine = orig.line + 1 + nextRest.length;
    return others;
  });
  if (!changed) return null;
  if (spawnedDoneLine >= 0) {
    const kanbanSynced = syncKanbanTaskInBody(out, spawnedDoneLine, true, inserted);
    if (kanbanSynced != null) return kanbanSynced;
    if (sinkChecked) {
      return groupChecked
        ? groupTaskInBody(out, spawnedDoneLine, true, completedTitle)
        : moveTaskToGroupEdgeInBody(out, spawnedDoneLine);
    }
  }
  return out;
}

/**
 * Rewrite one task line's priority token in a Markdown body. Returns the new
 * body, or null if `lineIdx` no longer holds the task `text`.
 */
export function setTaskPriorityInBody(
  body: string,
  lineIdx: number,
  expectedText: string,
  priority: TaskPriority | null,
  source?: TaskSource,
): string | null {
  if (source?.item !== undefined) return rewriteAligned(body, lineIdx, expectedText, source.item, {
    kind: 'priority', value: priority && String(priority),
  });
  const lines = body.split(/\r?\n/);
  const line = lines[lineIdx];
  const prose = outsideFences(lines);
  if (line == null || !prose[lineIdx]) return null;
  const m = matchTask(line);
  if (!m || taskText(m[4]) !== expectedText) return null;
  const [, indent, marker, box, rest] = m;
  const nextRest = beforeBreak(rest ?? '', (s) => replaceTaskPriorityInText(s, priority));
  lines[lineIdx] = `${m.quote}${indent}${marker} [${box}]${nextRest ? ' ' + nextRest : ''}`;
  return lines.join('\n');
}

/**
 * Move open task lines in one Markdown body to `targetDay`, each matched by `lineIdx` and `text`, and skipped
 * if checked, fenced, edited since, without a reminder, or already due on or after `targetDay` (the overdue
 * catch-up). `anyDay` (the calendar's moves) skips only a line due on it; `today` keeps an alert day
 * still ahead at its distance (`moveTaskReminderToDay`). Returns the updated body, or null if no line changed.
 */
export function rescheduleTasksInBody(
  body: string,
  targets: readonly Pick<TaskItem, 'lineIdx' | 'text' | 'source'>[],
  targetDay: string,
  opts: { anyDay?: boolean; today?: string | null; strict?: boolean } = {},
): string | null {
  if (targets.length === 0) return null;
  const lines = body.split(/\r?\n/);
  const prose = outsideFences(lines);
  let moved = 0;
  for (const target of targets) {
    const line = lines[target.lineIdx];
    if (line == null || !prose[target.lineIdx]) continue;
    const item = target.source?.item;
    const m = matchTask(line);
    if (item === undefined && (!m || m[3] !== ' ' || taskText(m[4]) !== target.text)) continue;
    const { reminder: current, source } = m ? taskLineReminder(lines, prose, target.lineIdx, m) : { reminder: extractTaskReminder(target.text), source: target.source };
    if (!sameTaskSource(source, target.source)) continue;
    if (!current || (opts.anyDay ? current.day === targetDay : current.day >= targetDay)) continue;
    const next = moveTaskReminderToDay(current, targetDay, opts.today);
    if (item !== undefined) {
      const changedLine = editAlignedTask(line, item, target.text, { kind: 'reminder', value: formatTaskReminderSpec(next) }, true);
      if (!changedLine) continue;
      lines[target.lineIdx] = changedLine;
    } else if (source) {
      lines[source.line] = replaceContinuation(lines[source.line]!, next);
    } else if (m) {
      const [, indent, marker, box, rest] = m;
      const nextRest = beforeBreak(rest ?? '', (s) => replaceTaskReminderInText(s, next));
      lines[target.lineIdx] = `${m.quote}${indent}${marker} [${box}]${nextRest ? ' ' + nextRest : ''}`;
    }
    moved++;
  }
  return moved && (!opts.strict || moved === targets.length) ? lines.join('\n') : null;
}

/**
 * Format a shared URL, title, and/or text into one safe Markdown task-line
 * body (without the leading `- [ ] `). Valid http(s) links become clickable
 * Markdown links with their label escaped; plain text is escaped like
 * `appendLinesToBody` so characters such as `*`, `[`, or `#` stay literal.
 */
export function formatSharedTaskLine(input: {
  url?: string;
  title?: string;
  text?: string;
}): string {
  const url = input.url?.trim() ?? '';
  const title = (input.title ?? '').replace(/\s+/g, ' ').trim();
  const text = (input.text ?? '').replace(/\s+/g, ' ').trim();
  if (url && /^https?:\/\/\S+$/i.test(url)) {
    const safeUrl = url.replace(/[()]/g, (ch) => (ch === '(' ? '%28' : '%29'));
    const link = title && title !== url
      ? `[${title.replace(/[\\[\]]/g, '\\$&')}](${safeUrl})`
      : safeUrl;
    if (text && text !== title && text !== url) {
      return `${link} - ${escapeMarkdownText(text)}`;
    }
    return link;
  }
  const combined = title && text && text !== title ? `${title} - ${text}` : (text || title);
  if (!combined) return '';
  return guardMarkdownLineStart(escapeMarkdownText(combined));
}
