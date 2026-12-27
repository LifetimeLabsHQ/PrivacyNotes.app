import { alignedList, alignedText } from './tasks/aligned';
import { matchTask, outsideFences, taskText } from './tasks/taskLines';
import { dayNumber, daysInMonth, isTime, shiftDay, weekdayOf } from './schedule';
import { mapOutsideInlineCode, splitInlineCode } from './markdownEscape';

/**
 * Inline syntax and recurrence math for `:remind[<spec>]` on a checkbox (D = YYYY-MM-DD):
 * `D`, `D..D` span, `D HH:MM` alert, `D @D HH:MM` alert on another day, then
 * `[HH:MM] daily|weekdays|weekly [mon,thu]|monthly|yearly|every 2w mon,thu|+7d|+2w|+1m|+1y`.
 * No TipTap or i18n imports. Only aligned checklist HTML needs a document.
 */

/** Longest start-to-due span a checkbox carries (matches MAX_SPAN_DAYS in schedule.ts). */
export const MAX_TASK_SPAN_DAYS = 366;

export type TaskRepeatUnit = 'd' | 'w' | 'm' | 'y';
export type TaskScheduleEvery = 'day' | 'week' | 'month' | 'year';

export type TaskRepeat =
  | {
      mode: 'schedule';
      every: TaskScheduleEvery;
      interval: number;
      /** 0..6 (0 = Sunday). Only used when `every === 'week'`. */
      weekdays?: number[];
    }
  | {
      mode: 'after';
      interval: number;
      unit: TaskRepeatUnit;
    };

export type TaskReminder = {
  /** Local floating ISO due day `YYYY-MM-DD`. */
  day: string;
  /** Optional local floating ISO start day `YYYY-MM-DD`, strictly before `day`. */
  start?: string;
  /** Local floating 24h alert time `HH:MM`. Omitted for a quiet date-only task (no alert). */
  time?: string;
  /** Optional separate local floating ISO alert day `YYYY-MM-DD` (only when `time` is set and different from `day`). */
  alertDay?: string;
  repeat?: TaskRepeat;
};

export function taskAlertPassed(r: TaskReminder, now: { day: string; time: string }) {
  const day = r.alertDay ?? r.day;
  return !!r.time && (day < now.day || (day === now.day && r.time <= now.time));
}

/** Global regex matching `:remind[...]` tokens in a line or body (bounded to 96 inner chars). */
export const TASK_REMINDER_RE = /:remind\[([a-z0-9: +,.@-]{10,96})\]/g;

/** Anchored regex for parsing at the start of a slice (markdown-it inline rule). */
export const TASK_REMINDER_HEAD_RE = /^:remind\[([a-z0-9: +,.@-]{10,96})\]/;

const WEEKDAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const WEEKDAY_BY_NAME: Record<string, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};
const WORKWEEK = [1, 2, 3, 4, 5];

const UNIT_TO_EVERY: Record<TaskRepeatUnit, TaskScheduleEvery> = {
  d: 'day',
  w: 'week',
  m: 'month',
  y: 'year',
};

const EVERY_TO_UNIT: Record<TaskScheduleEvery, TaskRepeatUnit> = {
  day: 'd',
  week: 'w',
  month: 'm',
  year: 'y',
};

function isoOf(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function isValidIsoDay(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const y = Number(v.slice(0, 4));
  const m = Number(v.slice(5, 7));
  const d = Number(v.slice(8, 10));
  if (m < 1 || m > 12 || d < 1) return false;
  return d <= daysInMonth(y, m);
}

function parseWeekdaysToken(raw: string): number[] | null {
  const parts = raw.split(',');
  if (parts.length === 0 || parts.length > 7) return null;
  const out: number[] = [];
  for (const p of parts) {
    if (!Object.hasOwn(WEEKDAY_BY_NAME, p)) return null;
    out.push(WEEKDAY_BY_NAME[p]!);
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

function parseRepeatTail(tail: string): TaskRepeat | null {
  const trimmed = tail.trim();
  if (!trimmed) return null;
  // After completion: `+7d`, `+2w`, `+1m`, `+1y`
  const afterMatch = /^\+([1-9]\d{0,2})([dwmy])$/.exec(trimmed);
  if (afterMatch) {
    const interval = Number(afterMatch[1]);
    return { mode: 'after', interval, unit: afterMatch[2] as TaskRepeatUnit };
  }
  if (trimmed === 'daily') return { mode: 'schedule', every: 'day', interval: 1 };
  if (trimmed === 'weekdays') return { mode: 'schedule', every: 'week', interval: 1, weekdays: [...WORKWEEK] };
  if (trimmed === 'monthly') return { mode: 'schedule', every: 'month', interval: 1 };
  if (trimmed === 'yearly') return { mode: 'schedule', every: 'year', interval: 1 };
  if (trimmed === 'weekly') return { mode: 'schedule', every: 'week', interval: 1 };

  const weeklyDays = /^weekly ([a-z,]+)$/.exec(trimmed);
  if (weeklyDays) {
    const weekdays = parseWeekdaysToken(weeklyDays[1]!);
    if (!weekdays) return null;
    return { mode: 'schedule', every: 'week', interval: 1, weekdays };
  }

  const everyMatch = /^every ([1-9]\d{0,2})([dwmy])(?: ([a-z,]+))?$/.exec(trimmed);
  if (everyMatch) {
    const interval = Number(everyMatch[1]);
    const every = UNIT_TO_EVERY[everyMatch[2] as TaskRepeatUnit];
    if (everyMatch[3]) {
      if (every !== 'week') return null;
      const weekdays = parseWeekdaysToken(everyMatch[3]);
      if (!weekdays) return null;
      return { mode: 'schedule', every, interval, weekdays };
    }
    return { mode: 'schedule', every, interval };
  }

  return null;
}

/** Parse the inner payload of `:remind[<spec>]`, or null when invalid. */
export function parseTaskReminderSpec(spec: string): TaskReminder | null {
  const clean = spec.trim();
  const m = /^(\d{4}-\d{2}-\d{2})(?:\.\.(\d{4}-\d{2}-\d{2}))?(?: (?:@(\d{4}-\d{2}-\d{2}) )?(\d{2}:\d{2}))?(?: (.+))?$/.exec(clean);
  if (!m) return null;
  let start: string | undefined;
  let day: string;
  if (m[2] !== undefined) {
    start = m[1]!;
    day = m[2];
    if (!isValidIsoDay(start) || !isValidIsoDay(day)) return null;
    if (start >= day || dayNumber(day) - dayNumber(start) > MAX_TASK_SPAN_DAYS) return null;
  } else {
    day = m[1]!;
    if (!isValidIsoDay(day)) return null;
  }
  const rawAlertDay = m[3];
  const time = m[4];
  if (rawAlertDay !== undefined && !isValidIsoDay(rawAlertDay)) return null;
  if (time !== undefined && !isTime(time)) return null;
  const alertDay = time !== undefined && rawAlertDay && rawAlertDay !== day ? rawAlertDay : undefined;
  const base: TaskReminder = {
    day,
    ...(start ? { start } : {}),
    ...(time !== undefined ? { time } : {}),
    ...(alertDay ? { alertDay } : {}),
  };
  if (m[5] === undefined) return base;
  const repeat = parseRepeatTail(m[5]);
  if (!repeat) return null;
  return { ...base, repeat };
}

/** Format a TaskRepeat into its compact canonical suffix. */
function formatTaskRepeatToken(repeat: TaskRepeat): string {
  if (repeat.mode === 'after') {
    const n = Math.max(1, Math.min(999, Math.floor(repeat.interval)));
    return `+${n}${repeat.unit}`;
  }
  const n = Math.max(1, Math.min(999, Math.floor(repeat.interval)));
  const days = repeat.every === 'week' && repeat.weekdays?.length
    ? [...new Set(repeat.weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b)
    : undefined;
  const daysStr = days?.length ? days.map((d) => WEEKDAY_NAMES[d]!).join(',') : '';

  if (n === 1) {
    if (repeat.every === 'day') return 'daily';
    if (repeat.every === 'month') return 'monthly';
    if (repeat.every === 'year') return 'yearly';
    if (days && days.join(',') === WORKWEEK.join(',')) return 'weekdays';
    return daysStr ? `weekly ${daysStr}` : 'weekly';
  }
  const unit = EVERY_TO_UNIT[repeat.every];
  return daysStr ? `every ${n}${unit} ${daysStr}` : `every ${n}${unit}`;
}

/** Canonical inner payload for `:remind[<spec>]`. */
export function formatTaskReminderSpec(r: TaskReminder): string {
  const validStart =
    r.start && r.start < r.day && dayNumber(r.day) - dayNumber(r.start) <= MAX_TASK_SPAN_DAYS
      ? r.start
      : undefined;
  const datePart = validStart ? `${validStart}..${r.day}` : r.day;
  const alertPart = r.time
    ? r.alertDay && r.alertDay !== r.day
      ? `@${r.alertDay} ${r.time}`
      : r.time
    : '';
  const base = alertPart ? `${datePart} ${alertPart}` : datePart;
  return r.repeat ? `${base} ${formatTaskRepeatToken(r.repeat)}` : base;
}

/** Full Markdown directive token `:remind[...]`. */
export function taskReminderMarkdown(r: TaskReminder): string {
  return `:remind[${formatTaskReminderSpec(r)}]`;
}

/** Extract the first valid task reminder from a task line's text. */
export function extractTaskReminder(text: string): TaskReminder | null {
  if (!text.includes(':remind[')) return null;
  TASK_REMINDER_RE.lastIndex = 0;
  for (const segment of splitInlineCode(text)) {
    if (segment.code) continue;
    for (const match of segment.text.matchAll(TASK_REMINDER_RE)) {
      const parsed = parseTaskReminderSpec(match[1]!);
      if (parsed) return parsed;
    }
  }
  return null;
}

// A continuation has its own reminder line. HTML siblings share a physical
// line, so their ordinal is part of the write guard as well.
export type TaskSource = { line: number; item?: number; spec?: string };

export function taskBreak(text: string): string {
  if (text.endsWith('  ')) return text.slice(text.trimEnd().length);
  return text.endsWith('\\') && !text.endsWith('\\\\') ? '\\' : '';
}

export function sameTaskSource(a?: TaskSource, b?: TaskSource): boolean {
  return a?.line === b?.line && a?.item === b?.item && a?.spec === b?.spec;
}

export function taskLineReminder(lines: string[], prose: boolean[], i: number, m: NonNullable<ReturnType<typeof matchTask>>) {
  const first = extractTaskReminder(taskText(m[4]));
  if (first) return { reminder: first };
  for (let j = i + 1; prose[j]; j++) {
    const prev = lines[j - 1]!;
    if (!taskBreak(prev)) break;
    const next = lines[j]!;
    const prefix = m.quote + m[1];
    if (!next.startsWith(prefix) || matchTask(next)) break;
    const rest = next.slice(prefix.length);
    if (!/^[ \t]+\S/.test(rest) || /^(?:>|[-+*]\s|\d+[.)]\s)/.test(rest.trimStart())) break;
    const reminder = extractTaskReminder(rest);
    if (reminder) return { reminder, source: { line: j, spec: formatTaskReminderSpec(reminder) } };
  }
  return {};
}

type DatedTaskLine = { calendarKey?: number; lineIdx: number; text: string; reminder: TaskReminder; source?: TaskSource };

export function extractDatedOpenTasksFromBody(body: string | null | undefined): DatedTaskLine[] {
  if (!body || (!body.includes(':remind[') && !body.includes('data-pn-task-reminder'))) return [];
  const lines = body.split(/\r?\n/);
  const prose = outsideFences(lines);
  const out: DatedTaskLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!prose[i]) continue;
    const line = lines[i]!;
    const list = alignedList(line);
    if (list) {
      list.items.forEach((el, item) => {
        if (el.dataset.checked !== 'false') return;
        const text = alignedText(el);
        const reminder = extractTaskReminder(text);
        // Calendar keys distinguish same-line siblings. Writes use the physical source.
        if (reminder) out.push({ calendarKey: lines.length + out.length, lineIdx: i, text, reminder, source: { line: i, item } });
      });
      continue;
    }
    const m = matchTask(line);
    if (!m || m[3] !== ' ') continue;
    const { reminder, source } = taskLineReminder(lines, prose, i, m);
    if (reminder) out.push({ lineIdx: i, text: taskText(m[4]), reminder, source });
  }
  return out;
}

/** Strip every valid `:remind[...]` token from text (leaves invalid text untouched). */
export function stripTaskReminders(text: string): string {
  return mapOutsideInlineCode(text, (prose) =>
    prose.replace(TASK_REMINDER_RE, (run, inner: string) => (parseTaskReminderSpec(inner) ? '' : run))
      .replace(/[ \t]{2,}/g, ' '),
  ).trim();
}

/**
 * Replace, append, or remove the `:remind[...]` token inside a task line's text.
 * Keeps surrounding text intact; passing `null` removes all valid tokens.
 */
export function replaceTaskReminderInText(text: string, next: TaskReminder | null): string {
  let replaced = false;
  const out = mapOutsideInlineCode(text, (prose) => prose.replace(TASK_REMINDER_RE, (run, inner: string) => {
    if (!parseTaskReminderSpec(inner)) return run;
    if (!next || replaced) return '';
    replaced = true;
    return taskReminderMarkdown(next);
  }));
  if (!next || replaced) {
    return mapOutsideInlineCode(out, (prose) => prose.replace(/[ \t]{2,}/g, ' ')).trim();
  }
  const trimmed = out.trimEnd();
  return trimmed ? `${trimmed} ${taskReminderMarkdown(next)}` : taskReminderMarkdown(next);
}

// ── Recurrence stepping ───────────────────────────────────────────────

function addMonthsClamped(day: string, months: number): string {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7)) - 1;
  const d = Number(day.slice(8, 10));
  const total = m + months;
  const nextY = y + Math.floor(total / 12);
  const nextM = ((total % 12) + 12) % 12 + 1;
  const clampedD = Math.min(d, daysInMonth(nextY, nextM));
  return isoOf(nextY, nextM, clampedD);
}

function nextScheduledDay(startDay: string, repeat: Extract<TaskRepeat, { mode: 'schedule' }>, afterDay: string): string {
  const interval = Math.max(1, repeat.interval);
  const floor = startDay >= afterDay ? startDay : afterDay;

  if (repeat.every === 'day') {
    const diff = dayNumber(floor) - dayNumber(startDay);
    const steps = Math.floor(diff / interval) + 1;
    return shiftDay(startDay, steps * interval);
  }

  if (repeat.every === 'month') {
    const sy = Number(startDay.slice(0, 4));
    const sm = Number(startDay.slice(5, 7));
    const fy = Number(floor.slice(0, 4));
    const fm = Number(floor.slice(5, 7));
    const monthsDiff = (fy - sy) * 12 + (fm - sm);
    let k = Math.max(1, Math.floor(monthsDiff / interval));
    for (let guard = 0; guard < 24; guard++, k++) {
      const candidate = addMonthsClamped(startDay, k * interval);
      if (candidate > floor) return candidate;
    }
    return addMonthsClamped(startDay, (k + 1) * interval);
  }

  if (repeat.every === 'year') {
    const sy = Number(startDay.slice(0, 4));
    const fy = Number(floor.slice(0, 4));
    let k = Math.max(1, Math.floor((fy - sy) / interval));
    for (let guard = 0; guard < 12; guard++, k++) {
      const candidate = addMonthsClamped(startDay, k * interval * 12);
      if (candidate > floor) return candidate;
    }
    return addMonthsClamped(startDay, (k + 1) * interval * 12);
  }

  // Weekly: honor `weekdays` (0=Sun..6=Sat), defaulting to startDay's weekday.
  const weekdays = repeat.weekdays?.length
    ? [...new Set(repeat.weekdays)].sort((a, b) => a - b)
    : [weekdayOf(startDay)];
  const startWeekSun = shiftDay(startDay, -weekdayOf(startDay));
  const floorWeekSun = shiftDay(floor, -weekdayOf(floor));
  const weeksDiff = Math.floor((dayNumber(floorWeekSun) - dayNumber(startWeekSun)) / 7);
  let k = Math.max(0, Math.floor(weeksDiff / interval));
  for (let guard = 0; guard < 500; guard++, k++) {
    const weekSun = shiftDay(startWeekSun, k * interval * 7);
    for (const w of weekdays) {
      const candidate = shiftDay(weekSun, w);
      if (candidate > floor) return candidate;
    }
  }
  return shiftDay(floor, interval * 7);
}

/**
 * The next reminder day when a repeating task is checked off on `completedOn`,
 * or null if it does not repeat. `mode: 'after'` counts from `completedOn`;
 * `mode: 'schedule'` steps along the fixed schedule strictly past
 * `max(r.day, completedOn)`, so overdue chores and early finishes both land on the next date.
 */
export function nextTaskReminderDay(r: TaskReminder, completedOn: string): string | null {
  if (!r.repeat) return null;
  if (r.repeat.mode === 'after') {
    const n = Math.max(1, r.repeat.interval);
    switch (r.repeat.unit) {
      case 'd': return shiftDay(completedOn, n);
      case 'w': return shiftDay(completedOn, n * 7);
      case 'm': return addMonthsClamped(completedOn, n);
      case 'y': return addMonthsClamped(completedOn, n * 12);
    }
  }
  return nextScheduledDay(r.day, r.repeat, completedOn);
}

/** The next TaskReminder when a repeating task is completed on `completedOn`.
 *  Preserves start-to-due duration and any separate alert-day lead/lag offset. */
export function nextTaskReminder(r: TaskReminder, completedOn: string): TaskReminder | null {
  const day = nextTaskReminderDay(r, completedOn);
  return day ? moveTaskReminderToDay(r, day, null) : null;
}

/** Keep the time, repeat and span. Legacy moves snap an earlier alert to
 *  the due date when it falls before today. A reviewed move passes null
 *  to preserve the offset even when the alert has passed. */
export function moveTaskReminderToDay(r: TaskReminder, targetDay: string, today: string | null = targetDay): TaskReminder {
  const next: TaskReminder = { ...r, day: targetDay };
  if (r.start && r.start < r.day) {
    const span = dayNumber(r.day) - dayNumber(r.start);
    next.start = shiftDay(targetDay, -span);
  }
  if (r.time && r.alertDay && r.alertDay !== r.day) {
    const offset = dayNumber(r.alertDay) - dayNumber(r.day);
    const shifted = shiftDay(targetDay, offset);
    if (shifted !== targetDay && (today === null || shifted >= today)) next.alertDay = shifted;
    else delete next.alertDay;
  }
  return next;
}

/**
 * A task reminder with its due day set to `end` and its start kept, the way a
 * calendar bar's end grip sets an item's end day: an end on or before the
 * start leaves a one-day task on its start day. A separate alert day stays
 * where it was, unless it is now the due day itself.
 */
export function setTaskReminderEnd(r: TaskReminder, end: string): TaskReminder {
  const start = r.start && r.start < r.day ? r.start : r.day;
  const next: TaskReminder = { ...r, day: end > start ? end : start };
  if (end > start) next.start = start;
  else delete next.start;
  if (next.alertDay === next.day) delete next.alertDay;
  return next;
}

/** Quick-pick quiet date presets (Today, Tomorrow, Next week). */
export function taskDatePresets(
  now: Date = new Date(),
): Array<{ key: 'today' | 'tomorrow' | 'nextWeek'; day: string }> {
  const today = isoOf(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const dow = weekdayOf(today); // 0=Sun..6=Sat
  const daysToMon = dow === 0 ? 1 : 8 - dow;
  return [
    { key: 'today', day: today },
    { key: 'tomorrow', day: shiftDay(today, 1) },
    { key: 'nextWeek', day: shiftDay(today, daysToMon) },
  ];
}

/** Quick-pick reminder presets (Later today, Tomorrow, Next week). */
export function taskReminderPresets(
  now: Date = new Date(),
  defaultTime = '09:00',
): Array<{ key: 'laterToday' | 'tomorrow' | 'nextWeek'; day: string; time: string }> {
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const d = now.getDate();
  const today = isoOf(y, m, d);
  const out: Array<{ key: 'laterToday' | 'tomorrow' | 'nextWeek'; day: string; time: string }> = [];

  // Later today: +3 hours rounded up to the hour, up to 21:00; omitted late at night.
  const nextHour = now.getHours() + (now.getMinutes() > 0 ? 1 : 0);
  if (nextHour <= 20) {
    const targetHour = Math.min(21, Math.max(nextHour + 1, nextHour + 2));
    const time = `${String(targetHour).padStart(2, '0')}:00`;
    out.push({ key: 'laterToday', day: today, time });
  }

  const morning = isTime(defaultTime) ? defaultTime : '09:00';
  out.push({ key: 'tomorrow', day: shiftDay(today, 1), time: morning });

  // Next week: upcoming Monday (1..7 days ahead; on Monday -> next Monday).
  const dow = weekdayOf(today); // 0=Sun..6=Sat
  const daysToMon = dow === 0 ? 1 : 8 - dow;
  out.push({ key: 'nextWeek', day: shiftDay(today, daysToMon), time: morning });
  return out;
}
