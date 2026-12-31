import i18n from '../i18n';
import { escapeMarkdownText, mapOutsideInlineCode } from '../markdownEscape';
import { toLocalIso } from '../notesViewUtils';
import { isTime } from '../schedule';
import { rruleToRepeat } from '../icsRepeat';
import { isValidIsoDay, TASK_REMINDER_RE, taskReminderMarkdown, type TaskRepeat, type TaskRepeatUnit } from '../taskReminderSyntax';
import { TASK_PRIORITY_RE, taskPriorityMarkdown } from '../taskPrioritySyntax';
import { TASK_DONE_RE } from '../taskDoneSyntax';
import { escapeTypedTags } from './importHelpers';
import { linkifyLiteralText } from './linkify';

/**
 * ENEX v4 `<task>` and `<reminder>` parsing and Markdown rendering for `evernote.ts`.
 * Schema: https://xml.evernote.com/pub/evernote-export4.dtd
 */

interface EnexTaskReminder {
  reminderDate: string | null;
  uiOption: string;
  timeZone: string;
  dueDateOffset: number | null;
  status: string;
}

export interface EnexTask {
  idx: number;
  title: string;
  status: string;
  flagged: boolean;
  sortWeight: string;
  groupId: string;
  dueDate: string | null;
  dueDateUIOption: string;
  timeZone: string;
  recurrence: string;
  repeatAfterCompletion: boolean;
  reminders: EnexTaskReminder[];
}

interface EnexTaskFlags {
  tasks: number;
  taskReminders: number;
  taskUnsupportedRepeats: number;
  taskUnsupportedReminders: number;
}

type EnexTaskMsg = (key: string, options?: Record<string, unknown>) => string;

const REPEAT_UNIT_BY_EVERY = new Map<'day' | 'week' | 'month' | 'year', TaskRepeatUnit>([
  ['day', 'd'],
  ['week', 'w'],
  ['month', 'm'],
  ['year', 'y'],
]);

export function childOf(parent: Element | null | undefined, tag: string): Element | null {
  if (!parent) return null;
  for (const child of Array.from(parent.children)) {
    if (child.tagName === tag) return child;
  }
  return null;
}

export function childrenOf(parent: Element | null | undefined, tag: string): Element[] {
  if (!parent) return [];
  return Array.from(parent.children).filter((c) => c.tagName === tag);
}

export function childText(parent: Element | null | undefined, tag: string): string {
  return (childOf(parent, tag)?.textContent ?? '').trim();
}

export function parseEnexTasks(
  noteEl: Element,
  parseDate: (raw: string | null | undefined) => string | null,
): EnexTask[] {
  const tasks: EnexTask[] = [];
  for (const el of childrenOf(noteEl, 'task')) {
    const title = childText(el, 'title');
    const dueDate = parseDate(childText(el, 'dueDate'));
    const recurrence = childText(el, 'recurrence');
    const reminders: EnexTaskReminder[] = [];
    for (const rem of childrenOf(el, 'reminder')) {
      const rawOffset = childText(rem, 'dueDateOffset');
      const parsedOffset = rawOffset !== '' ? Number(rawOffset) : NaN;
      reminders.push({
        reminderDate: parseDate(childText(rem, 'reminderDate')),
        uiOption: childText(rem, 'reminderDateUIOption').toLowerCase(),
        timeZone: childText(rem, 'timeZone'),
        dueDateOffset: Number.isFinite(parsedOffset) ? parsedOffset : null,
        status: childText(rem, 'reminderStatus').toLowerCase(),
      });
    }
    if (!title && !dueDate && !recurrence && reminders.length === 0) continue;
    const rawFlag = childText(el, 'taskFlag').toLowerCase();
    tasks.push({
      idx: tasks.length,
      title,
      status: childText(el, 'taskStatus'),
      flagged: rawFlag === 'true' || rawFlag === '1',
      sortWeight: childText(el, 'sortWeight'),
      groupId: childText(el, 'taskGroupNoteLevelID'),
      dueDate,
      dueDateUIOption: childText(el, 'dueDateUIOption').toLowerCase(),
      timeZone: childText(el, 'timeZone'),
      recurrence,
      repeatAfterCompletion: childText(el, 'repeatAfterCompletion').toLowerCase() === 'true',
      reminders,
    });
  }
  return tasks;
}

function formatInstantInZone(iso: string, timeZone: string): { day: string; time: string } | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const tz = timeZone.trim();
  if (tz) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', { // date-ok: ISO parts in exported IANA timeZone
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(date);
      const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
      const day = `${get('year')}-${get('month')}-${get('day')}`;
      const h = get('hour') === '24' ? '00' : get('hour');
      const time = `${h}:${get('minute')}`;
      if (isValidIsoDay(day) && isTime(time)) return { day, time };
    } catch {
      // Unknown IANA zone: fall back to local time below.
    }
  }
  const day = toLocalIso(date);
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  return isValidIsoDay(day) && isTime(time) ? { day, time } : null;
}

function escapeTaskTokens(text: string): string {
  if (!text.includes(':remind[') && !text.includes(':p[') && !text.includes(':done[')) return text;
  return mapOutsideInlineCode(text, (prose) =>
    prose
      .replace(TASK_REMINDER_RE, escapeMarkdownText)
      .replace(TASK_PRIORITY_RE, escapeMarkdownText)
      .replace(TASK_DONE_RE, escapeMarkdownText),
  );
}

function formatTaskInlineText(raw: string): string {
  const singleLine = raw.replace(/\r?\n+/g, ' ').trim();
  if (!singleLine) return '';
  const linked = linkifyLiteralText(singleLine, escapeMarkdownText);
  return escapeTaskTokens(escapeTypedTags(linked.markdown));
}

function parseTaskRepeat(
  rawRule: string,
  dueDay: string | undefined,
  afterCompletion: boolean,
): TaskRepeat | undefined {
  const rule = rawRule.trim().replace(/^RRULE:/i, '');
  if (!rule || !dueDay) return undefined;
  const parsed = rruleToRepeat(rule, dueDay);
  if (!parsed.ok) return undefined;
  const { repeat, until } = parsed;
  if (until !== undefined || repeat.count !== undefined) return undefined;
  if (repeat.monthly === 'weekday' || repeat.nth !== undefined) return undefined;
  if (afterCompletion) {
    if (repeat.weekdays?.length) return undefined;
    const unit = REPEAT_UNIT_BY_EVERY.get(repeat.every);
    if (!unit) return undefined;
    return {
      mode: 'after',
      interval: repeat.interval,
      unit,
    };
  }
  return {
    mode: 'schedule',
    every: repeat.every,
    interval: repeat.interval,
    ...(repeat.weekdays?.length ? { weekdays: repeat.weekdays } : {}),
  };
}

export function sortEnexTasks(tasks: EnexTask[]): EnexTask[] {
  return [...tasks].sort((a, b) =>
    a.sortWeight < b.sortWeight ? -1 : a.sortWeight > b.sortWeight ? 1 : a.idx - b.idx
  );
}

export function renderEnexTask(task: EnexTask, flags: EnexTaskFlags, msg: EnexTaskMsg): string {
  const status = task.status.toLowerCase();
  const done = status === 'completed' || status === 'closed';
  const title = formatTaskInlineText(task.title) || i18n.t('importLog:microsoftToDo.untitledTask');

  const due = task.dueDate ? formatInstantInZone(task.dueDate, task.timeZone) : null;
  const dueDateOnly = task.dueDateUIOption === 'date_only';
  const dueTime = due && !dueDateOnly ? due.time : undefined;

  const resolvedAlerts: Array<{ day: string; time: string }> = [];
  for (const rem of task.reminders) {
    if (rem.status === 'muted') continue;
    const zone = rem.timeZone || task.timeZone;
    if (rem.reminderDate) {
      const dt = formatInstantInZone(rem.reminderDate, zone);
      if (dt) {
        resolvedAlerts.push({
          day: dt.day,
          time: rem.uiOption === 'date_only' ? '09:00' : dt.time,
        });
        continue;
      }
    }
    if (rem.uiOption === 'relative_to_due' && rem.dueDateOffset === 0 && due) {
      resolvedAlerts.push({ day: due.day, time: dueTime ?? '09:00' });
      continue;
    }
    if (rem.dueDateOffset !== null || rem.uiOption === 'relative_to_due') {
      flags.taskUnsupportedReminders++;
    }
  }

  const primaryAlert = resolvedAlerts[0];
  const extraAlerts = resolvedAlerts.slice(1);
  if (extraAlerts.length > 0) flags.taskUnsupportedReminders += extraAlerts.length;

  const repeat = task.recurrence
    ? parseTaskRepeat(task.recurrence, due?.day ?? primaryAlert?.day, task.repeatAfterCompletion)
    : undefined;
  const rawRepeat = task.recurrence.trim();
  const unsupportedRepeat = Boolean(rawRepeat && !repeat);
  if (unsupportedRepeat) flags.taskUnsupportedRepeats++;

  let reminderToken = '';
  let keptDueTimeNote = '';
  if (primaryAlert) {
    const targetDay = due?.day ?? primaryAlert.day;
    reminderToken = taskReminderMarkdown({
      day: targetDay,
      ...(primaryAlert.day !== targetDay ? { alertDay: primaryAlert.day } : {}),
      time: primaryAlert.time,
      ...(repeat ? { repeat } : {}),
    });
    if (dueTime && (primaryAlert.day !== targetDay || primaryAlert.time !== dueTime)) {
      keptDueTimeNote = `(${i18n.t('importLog:microsoftToDo.dueValue', { value: dueTime })})`;
    }
  } else if (due) {
    reminderToken = taskReminderMarkdown({
      day: due.day,
      ...(dueTime ? { time: dueTime } : {}),
      ...(repeat ? { repeat } : {}),
    });
  }

  if (reminderToken) flags.taskReminders++;

  const meta: string[] = [];
  if (task.flagged) meta.push(taskPriorityMarkdown(1));
  if (keptDueTimeNote) meta.push(keptDueTimeNote);
  if (unsupportedRepeat) {
    meta.push(`(${i18n.t('importLog:microsoftToDo.repeatsValue', { value: formatTaskInlineText(rawRepeat) })})`);
  }
  for (const extra of extraAlerts) {
    meta.push(`(${msg('reminderValue', { value: `${extra.day} ${extra.time}` })})`);
  }
  if (reminderToken) meta.push(reminderToken);

  const suffix = meta.length > 0 ? ` ${meta.join(' ')}` : '';
  return `- [${done ? 'x' : ' '}] ${title}${suffix}`;
}

export function groupIdFromStyle(style: string): string {
  return (style.match(/--en-id:\s*([^;\s"']+)/i)?.[1] ?? '').trim().toLowerCase();
}

export function prepareTaskGroups(
  bodyEl: Element,
  tasks: EnexTask[],
): { taskGroupsById: Map<string, EnexTask[]>; fallbackTaskGroups: EnexTask[][] } {
  const taskGroupsById = new Map<string, EnexTask[]>();
  const fallbackTaskGroups: EnexTask[][] = [];
  if (tasks.length === 0) return { taskGroupsById, fallbackTaskGroups };

  const explicitIds = new Set<string>();
  let anonymousCount = 0;
  for (const el of Array.from(bodyEl.querySelectorAll('[style*="--en-task-group"]'))) {
    const style = el.getAttribute('style') ?? '';
    if (!/--en-task-group:\s*true/i.test(style)) continue;
    const id = groupIdFromStyle(style);
    if (id) explicitIds.add(id);
    else anonymousCount++;
  }

  const unmatchedByGroup = new Map<string, EnexTask[]>();
  for (const task of tasks) {
    const key = task.groupId.toLowerCase();
    if (key && explicitIds.has(key)) {
      const list = taskGroupsById.get(key) ?? [];
      list.push(task);
      taskGroupsById.set(key, list);
    } else {
      const list = unmatchedByGroup.get(key) ?? [];
      list.push(task);
      unmatchedByGroup.set(key, list);
    }
  }

  for (const [key, list] of taskGroupsById) {
    taskGroupsById.set(key, sortEnexTasks(list));
  }

  const unmatchedGroups = [...unmatchedByGroup.values()].map(sortEnexTasks);
  if (anonymousCount === 1 && unmatchedGroups.length > 0) {
    fallbackTaskGroups.push(unmatchedGroups.flat());
  } else if (anonymousCount > 1) {
    fallbackTaskGroups.push(...unmatchedGroups.slice(0, anonymousCount));
  }

  return { taskGroupsById, fallbackTaskGroups };
}
