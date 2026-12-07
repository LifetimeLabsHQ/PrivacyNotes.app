import { guardMarkdownLineStart, escapeMarkdownText } from './markdownEscape';
import { hhmm } from './localDate';
import { toLocalIso } from './intlFormat';
import { parseQuickAdd, plainWordsHint, replaceShorthandWithPlain, type EngineWords, type QuickAdd, type QuickAddWords } from './quickAdd';
import { quickAddContext } from './quickAddContext';
import { taskPriorityMarkdown, type TaskPriority } from './taskPrioritySyntax';
import { taskReminderMarkdown, type TaskReminder, type TaskRepeat } from './taskReminderSyntax';

/**
 * Pure + lazy-loadable helpers that turn a single typed quick-task line
 * (Tasks quick-add bar, Home Tasks widget, Ninja `>>` into a task list) into
 * safe Markdown carrying `:p[1..3]` priority and `:remind[...]` reminder tokens.
 *
 * Kept out of `tasks.ts` so `quickAdd.ts` stays off the app's boot path.
 */

export function quickAddToTaskReminder(
  parsed: QuickAdd,
  today: string,
): TaskReminder | null {
  if (!parsed.day && !parsed.time && !parsed.repeat) return null;
  const firstDay = parsed.day ?? today;
  const hasSpan = Boolean(parsed.end && parsed.end > firstDay);
  const start = hasSpan ? firstDay : undefined;
  const day = hasSpan ? parsed.end! : firstDay;
  const time = parsed.time;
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
    ...(repeat ? { repeat } : {}),
  };
}

const TASK_PARTS_FULL = ['date', 'span', 'time', 'repeat', 'priority'] as const;
const TASK_PARTS_DATE_ONLY = ['date', 'span', 'repeat', 'priority'] as const;

export type QuickTaskCtx = {
  words: QuickAddWords;
  engine: EngineWords;
  today: string;
  now?: string;
};

export function quickAddToCheckboxLine(
  input: string,
  ctx: QuickTaskCtx,
  allowAlert: boolean,
): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  // Use `as: 'event'` so repeating phrases ("every friday", "@daily") parse and
  // map into `:remind[...]`; `only` keeps tags, durations, spaces and type words
  // intact inside the task text instead of silently stripping them. Date-only
  // due dates and repeats stay free; clock times (alerts) require Pro.
  const parsed = parseQuickAdd(trimmed, {
    ...ctx,
    as: 'event',
    only: allowAlert ? TASK_PARTS_FULL : TASK_PARTS_DATE_ONLY,
  });
  const reminder = quickAddToTaskReminder(parsed, ctx.today);
  const priority = parsed.priority ?? null;
  const title = parsed.title.trim();
  if (!title) {
    return guardMarkdownLineStart(escapeMarkdownText(trimmed));
  }
  if (!priority && !reminder) {
    return guardMarkdownLineStart(escapeMarkdownText(title));
  }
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
    { ...quickAddContext(), today: toLocalIso(now), now: hhmm(now) },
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
  const trimmed = draft.trim();
  if (!trimmed) return null;
  const parsed = parseQuickAdd(trimmed, {
    ...ctx,
    as: 'event',
    only: allowAlert ? TASK_PARTS_FULL : TASK_PARTS_DATE_ONLY,
  });
  const reminder = quickAddToTaskReminder(parsed, ctx.today);
  const priority = parsed.priority ?? null;
  if (!parsed.title.trim() || (!priority && !reminder)) return null;
  const shownParts = parsed.parts;
  const hint = plainWordsHint(parsed);
  return { parsed, reminder, priority, shownParts, hint, today: ctx.today };
}

/** Live preview of priority, due date/alert, and shorthand hints for a quick-task input. */
export function previewQuickTaskInput(draft: string, allowAlert: boolean): QuickTaskPreview | null {
  const now = new Date();
  return previewQuickTaskWithCtx(
    draft,
    { ...quickAddContext(), today: toLocalIso(now), now: hhmm(now) },
    allowAlert,
  );
}

export { replaceShorthandWithPlain };
