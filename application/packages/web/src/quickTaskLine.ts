import { guardMarkdownLineStart, escapeMarkdownText } from './markdownEscape';
import { hhmm } from './localDate';
import { toLocalIso } from './intlFormat';
import { parseQuickAdd, plainWordsHint, replaceShorthandWithPlain, type EngineWords, type QuickAdd, type QuickAddPartKind, type QuickAddWords } from './quickAdd';
import { quickAddContext } from './quickAddContext';
import { isTime, minutesOf, shiftDay, timeFromMinutes } from './schedule';
import { defaultAllDayAlertAt } from './scheduleText';
import { taskPriorityMarkdown, type TaskPriority } from './taskPrioritySyntax';
import { taskDoneNow } from './taskDoneSyntax';
import { taskAlertPassed, taskReminderMarkdown, type TaskReminder, type TaskRepeat } from './taskReminderSyntax';
import { loadLocalSettings } from './userSettings';

/**
 * Pure, lazy-loadable helpers that turn a typed quick-task line (Tasks quick-add
 * bar, Home Tasks widget, Ninja `>>`) into safe Markdown carrying `:p[1..3]`
 * priority and `:remind[...]` tokens. Kept out of `tasks.ts` so `quickAdd.ts`
 * stays off the app's boot path.
 */

export function quickAddToTaskReminder(
  parsed: QuickAdd,
  today: string,
  defaultAlertTime = '09:00',
): TaskReminder | null {
  if (!parsed.day && !parsed.time && !parsed.repeat && !parsed.alerts.length) return null;
  const firstDay = parsed.day ?? today;
  const hasSpan = Boolean(parsed.end && parsed.end > firstDay);
  const start = hasSpan ? firstDay : undefined;
  const day = hasSpan ? parsed.end! : firstDay;
  let time = parsed.time;
  let alertDay: string | undefined;
  const alert = parsed.alerts[0];
  if (alert) {
    const baseTime = time && isTime(time) ? time : (isTime(defaultAlertTime) ? defaultAlertTime : '09:00');
    if ('before' in alert) {
      const total = minutesOf(baseTime) - alert.before;
      const resolvedDay = shiftDay(day, Math.floor(total / 1440));
      time = timeFromMinutes(total);
      alertDay = resolvedDay !== day ? resolvedDay : undefined;
    } else if ('days' in alert) {
      const resolvedDay = shiftDay(day, -alert.days);
      time = alert.at;
      alertDay = resolvedDay !== day ? resolvedDay : undefined;
    } else {
      time = alert.at;
      alertDay = alert.on !== day ? alert.on : undefined;
    }
  }
  let repeat: TaskRepeat | undefined;
  if (parsed.repeat) {
    repeat = {
      mode: 'schedule',
      every: parsed.repeat.every,
      interval: Math.max(1, parsed.repeat.interval),
      ...(parsed.repeat.every === 'week' && parsed.repeat.weekdays?.length
        ? { weekdays: parsed.repeat.weekdays }
        : {}),
    };
  }
  return {
    day,
    ...(start ? { start } : {}),
    ...(time ? { time } : {}),
    ...(alertDay ? { alertDay } : {}),
    ...(repeat ? { repeat } : {}),
  };
}

const TASK_PARTS_FULL = ['date', 'span', 'time', 'alert', 'repeat', 'priority'] as const;
const TASK_PARTS_DATE_ONLY = ['date', 'span', 'repeat', 'priority'] as const;

export type QuickTaskCtx = {
  words: QuickAddWords;
  engine: EngineWords;
  today: string;
  now?: string;
  defaultAlertTime?: string;
  folders?: Parameters<typeof parseQuickAdd>[1]['folders'];
  spaces?: Parameters<typeof parseQuickAdd>[1]['spaces'];
  defaultDay?: string;
};

export type TaskReading = {
  raw: string;
  parsed: QuickAdd;
  reminder: TaskReminder | null;
  lossy: boolean;
  paid: boolean;
};

export function missedAlert({ reminder, parsed }: TaskReading) {
  return !!(parsed.title.trim() && reminder?.time && taskAlertPassed(reminder, taskDoneNow()));
}

// Keep the original words for edits or explicit literal insertion. A
// bounded repeat is never remapped to a perpetual task.
export function parseTaskInput(input: string, ctx: QuickTaskCtx, paid: boolean, kind: 'line' | 'item' | 'ninja',
  prefill?: { time?: string; timeEnd?: string }): TaskReading {
  const raw = input.trim();
  const only: QuickAddPartKind[] = [...(paid ? TASK_PARTS_FULL : TASK_PARTS_DATE_ONLY)];
  if (kind !== 'line') only.push('tag', 'folder', 'space');
  if (kind === 'ninja') only.push('type');
  if (paid && kind !== 'line') only.push('duration');
  const parsed = parseQuickAdd(raw, { ...ctx, as: 'task', only });
  if (ctx.defaultDay && !parsed.day) parsed.day = ctx.defaultDay;
  if (paid && ctx.defaultDay && parsed.day === ctx.defaultDay && prefill?.time && !parsed.time) {
    parsed.time = prefill.time;
    parsed.timeEnd = prefill.timeEnd;
  }
  if (!paid && (parsed.alerts.length || parsed.time || parsed.timeEnd)) {
    // Even an unfamiliar time-implying shorthand must fail closed.
    return { raw, parsed: { title: raw, type: null, parts: [], alerts: [], tags: [], folderId: null, space: null },
      lossy: false, paid, reminder: null };
  }
  const r = parsed.repeat;
  const lossy = !!(parsed.timeEnd || parsed.alerts.length > 1 || r?.until || r?.count || r?.skip?.length ||
    r?.monthly === 'weekday' || r?.nth);
  const reminder = lossy ? null : quickAddToTaskReminder(parsed, ctx.today, ctx.defaultAlertTime);
  return { raw, parsed, reminder, paid, lossy };
}

export function quickAddToCheckboxLine(input: string, ctx: QuickTaskCtx, allowAlert: boolean): string {
  return checkboxFromReading(parseTaskInput(input, ctx, allowAlert, 'line'));
}

export function checkboxFromReading(read: TaskReading): string {
  const { raw, reminder, lossy, parsed } = read;
  const priority = parsed.priority;
  const title = parsed.title.trim();
  if (lossy || !title) return guardMarkdownLineStart(escapeMarkdownText(raw));
  if (!priority && !reminder) return guardMarkdownLineStart(escapeMarkdownText(title));
  const tokens: string[] = [];
  if (priority) tokens.push(taskPriorityMarkdown(priority));
  if (reminder) tokens.push(taskReminderMarkdown(reminder));
  return `${guardMarkdownLineStart(escapeMarkdownText(title))} ${tokens.join(' ')}`;
}

/** Format one quick-task line using the app's active locale and local clock. */
export function formatQuickTaskInput(input: string, allowAlert: boolean): string {
  const now = new Date();
  return quickAddToCheckboxLine(
    input,
    { ...quickAddContext(), today: toLocalIso(now), now: hhmm(now), defaultAlertTime: defaultAllDayAlertAt(loadLocalSettings().calendar) },
    allowAlert,
  );
}

export type QuickTaskPreview = {
  parsed: QuickAdd;
  reminder: TaskReminder | null;
  priority: TaskPriority | null;
  shownParts: QuickAdd['parts'];
  hint: string | null;
  today: string;
};

/** Pure live preview of priority, due date/alert, and shorthand hints for a quick-task line. */
export function previewQuickTaskWithCtx(
  draft: string,
  ctx: QuickTaskCtx,
  allowAlert: boolean,
): QuickTaskPreview | null {
  return taskPreviewOf(parseTaskInput(draft, ctx, allowAlert, 'line'), ctx.today);
}

export function taskPreviewOf({ parsed, reminder, lossy }: TaskReading, today: string): QuickTaskPreview | null {
  if (lossy) return null;
  const priority = parsed.priority ?? null;
  if (!parsed.title.trim() || (!priority && !reminder)) return null;
  const shownParts = parsed.parts;
  const hint = plainWordsHint(parsed);
  return { parsed, reminder, priority, shownParts, hint, today };
}

/** Live preview of priority, due date/alert, and shorthand hints for a quick-task input. */
export function previewQuickTaskInput(draft: string, allowAlert: boolean): QuickTaskPreview | null {
  const now = new Date();
  return previewQuickTaskWithCtx(
    draft,
    { ...quickAddContext(), today: toLocalIso(now), now: hhmm(now), defaultAlertTime: defaultAllDayAlertAt(loadLocalSettings().calendar) },
    allowAlert,
  );
}

export { replaceShorthandWithPlain };
