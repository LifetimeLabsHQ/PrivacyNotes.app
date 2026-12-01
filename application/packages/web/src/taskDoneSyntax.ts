/**
 * Inline Markdown syntax for the moment a checkbox was ticked off.
 *
 * Stored directly on a checked task line as `:done[YYYY-MM-DD HH:MM]`, sibling
 * of `:remind[...]` (`taskReminderSyntax.ts`) and `:p[1..3]`
 * (`taskPrioritySyntax.ts`). Ticking a task writes it, unticking removes it,
 * so a repeating task's completed copies form a dated history. The time is
 * optional on read (`:done[2026-11-28]` is valid) for hand-typed lines.
 * Both parts are the device's local floating date and time, like reminders.
 *
 * Leaf module: no TipTap, DOM, or i18n imports so boot-path readers
 * (`tasks.ts`, `notesViewUtils.ts`, `markdownRender.ts`) stay light.
 */

import { isValidIsoDay } from './taskReminderSyntax';
import { isTime } from './schedule';
import { toLocalIso } from './intlFormat';

export type TaskDone = {
  /** Local floating ISO day `YYYY-MM-DD`. */
  day: string;
  /** Local floating 24h time `HH:MM`, absent when the line had none. */
  time?: string;
};

/** Global regex matching `:done[...]` tokens in a line or body. */
export const TASK_DONE_RE = /:done\[(\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?)\]/g;

/** Anchored regex for parsing at the start of a slice (markdown-it inline rule). */
export const TASK_DONE_HEAD_RE = /^:done\[(\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?)\]/;

/** Parse the inside of `:done[...]`, or null when the date or time is not real. */
export function parseTaskDoneSpec(spec: string): TaskDone | null {
  const [day, time, extra] = spec.trim().split(' ');
  if (!day || extra !== undefined || !isValidIsoDay(day)) return null;
  if (time === undefined) return { day };
  return isTime(time) ? { day, time } : null;
}

/** The inside of `:done[...]`: `YYYY-MM-DD HH:MM`, or the day alone. */
export function formatTaskDoneSpec(d: TaskDone): string {
  return d.time ? `${d.day} ${d.time}` : d.day;
}

/** Canonical Markdown token, e.g. `:done[2026-11-28 14:05]`. */
export function taskDoneMarkdown(d: TaskDone): string {
  return `:done[${formatTaskDoneSpec(d)}]`;
}

/** The stamp for a task ticked off at `now`, in the device's local time. */
export function taskDoneNow(now = new Date()): TaskDone {
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return { day: toLocalIso(now), time: `${hh}:${mm}` };
}

/** The first valid `:done[...]` stamp in a task line's text, or null. */
export function extractTaskDone(text: string): TaskDone | null {
  TASK_DONE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TASK_DONE_RE.exec(text)) !== null) {
    const parsed = parseTaskDoneSpec(m[1]!);
    if (parsed) return parsed;
  }
  return null;
}

/**
 * Replace, append, or remove the `:done[...]` stamp inside a task line's text.
 * Keeps the rest of the line (reminder, priority, tags) intact; passing `null`
 * removes every valid stamp. A run that does not parse is left as typed.
 */
export function replaceTaskDoneInText(text: string, next: TaskDone | null): string {
  let replaced = false;
  const out = text.replace(TASK_DONE_RE, (run, inner: string) => {
    if (!parseTaskDoneSpec(inner)) return run;
    if (!next || replaced) return '';
    replaced = true;
    return taskDoneMarkdown(next);
  });
  const tidy = out.replace(/[ \t]{2,}/g, ' ').trim();
  if (!next || replaced) return tidy;
  return tidy ? `${tidy} ${taskDoneMarkdown(next)}` : taskDoneMarkdown(next);
}
