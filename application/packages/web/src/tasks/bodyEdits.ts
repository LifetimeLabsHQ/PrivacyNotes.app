// Pure rewrites of a note body's task lines; the writes that store them are in noteWrites.ts.
import { escapeMarkdownText, guardMarkdownLineStart } from '../markdownEscape';
import {
  extractTaskReminder,
  moveTaskReminderToDay,
  nextTaskReminder,
  replaceTaskReminderInText,
  type TaskReminder,
} from '../taskReminderSyntax';
import { replaceTaskDoneInText, taskDoneNow, type TaskDone } from '../taskDoneSyntax';
import { replaceTaskPriorityInText, type TaskPriority } from '../taskPrioritySyntax';
import type { TaskItem } from './extract';
import { mapTaskLists, matchTask, outsideFences, taskText, type TaskNode } from './taskLines';
import {
  appendTaskToBody,
  groupTaskInBody,
  hasUngroupedStatusTasks,
  pruneEmptyCompletedFolds,
  sortGroupedCompletedFolds,
  unwrapTaskOnlyCompletedFolds,
} from './completedFolds';
import { syncKanbanTaskInBody } from './kanbanSync';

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
): string | null {
  const lines = body.split(/\r?\n/);
  const line = lines[lineIdx];
  if (line == null || !outsideFences(lines)[lineIdx]) return null;
  const m = matchTask(line);
  if (!m || taskText(m[4]) !== text) return null;
  const [, indent, marker, , rest] = m;
  const stamped = replaceTaskDoneInText(rest ?? '', checked ? done : null);
  lines[lineIdx] = `${m.quote}${indent}${marker} [${checked ? 'x' : ' '}] ${stamped}`.replace(/\s+$/, '');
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
  return mapTaskLists(body, (items) => {
    const self = items.findIndex((it) => it.line === lineIdx);
    if (self < 0) return items;
    const others = items.filter((_, k) => k !== self);
    let lastOpen = -1;
    others.forEach((it, k) => { if (!it.checked) lastOpen = k; });
    others.splice(lastOpen + 1, 0, items[self]!);
    return others;
  });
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
): string | null {
  const lines = body.split(/\r?\n/);
  const line = lines[lineIdx];
  if (line == null || !outsideFences(lines)[lineIdx]) return null;
  const m = matchTask(line);
  if (!m || taskText(m[4]) !== expectedText) return null;
  const [, indent, marker, box, rest] = m;
  const nextRest = replaceTaskReminderInText(rest ?? '', reminder);
  lines[lineIdx] = `${m.quote}${indent}${marker} [${box}] ${nextRest}`.replace(/\s+$/, '');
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
): string | null {
  const lines = body.split(/\r?\n/);
  const line = lines[lineIdx];
  if (line == null || !outsideFences(lines)[lineIdx]) return null;
  const m = matchTask(line);
  if (!m || taskText(m[4]) !== expectedText) return null;
  const current = extractTaskReminder(m[4] ?? '');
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
    const doneHead = `${headMatch.quote}${indent}${marker} [x] ${replaceTaskDoneInText(replaceTaskReminderInText(rest ?? '', null), done)}`.replace(/\s+$/, '');
    const nextHead = `${headMatch.quote}${indent}${marker} [ ] ${replaceTaskDoneInText(replaceTaskReminderInText(rest ?? '', next), null)}`.replace(/\s+$/, '');
    const doneNode: TaskNode = { ...orig, head: doneHead, checked: true };
    const nextRest = orig.rest.length ? uncheckAllTasksInBody(orig.rest.join('\n')).split('\n') : [];
    const nextNode: TaskNode = { ...orig, head: nextHead, rest: nextRest, checked: false };
    changed = true;

    const others = items.slice();
    others.splice(self, 1, nextNode, doneNode);
    spawnedDoneLine = orig.line + 1 + nextRest.length;
    return others;
  });
  if (!changed) return null;
  if (spawnedDoneLine >= 0) {
    const kanbanSynced = syncKanbanTaskInBody(out, spawnedDoneLine, true);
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
): string | null {
  const lines = body.split(/\r?\n/);
  const line = lines[lineIdx];
  if (line == null || !outsideFences(lines)[lineIdx]) return null;
  const m = matchTask(line);
  if (!m || taskText(m[4]) !== expectedText) return null;
  const [, indent, marker, box, rest] = m;
  const nextRest = replaceTaskPriorityInText(rest ?? '', priority);
  lines[lineIdx] = `${m.quote}${indent}${marker} [${box}] ${nextRest}`.replace(/\s+$/, '');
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
  targets: readonly Pick<TaskItem, 'lineIdx' | 'text'>[],
  targetDay: string,
  opts: { anyDay?: boolean; today?: string } = {},
): string | null {
  if (targets.length === 0) return null;
  const lines = body.split(/\r?\n/);
  const prose = outsideFences(lines);
  let changed = false;
  for (const target of targets) {
    const line = lines[target.lineIdx];
    if (line == null || !prose[target.lineIdx]) continue;
    const m = matchTask(line);
    if (!m || m[3] !== ' ' || taskText(m[4]) !== target.text) continue;
    const current = extractTaskReminder(m[4] ?? '');
    if (!current || (opts.anyDay ? current.day === targetDay : current.day >= targetDay)) continue;
    const next = moveTaskReminderToDay(current, targetDay, opts.today);
    const [, indent, marker, box, rest] = m;
    const nextRest = replaceTaskReminderInText(rest ?? '', next);
    lines[target.lineIdx] = `${m.quote}${indent}${marker} [${box}] ${nextRest}`.replace(/\s+$/, '');
    changed = true;
  }
  return changed ? lines.join('\n') : null;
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
