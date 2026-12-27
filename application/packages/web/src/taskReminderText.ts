import type { TFunction } from 'i18next';
import { formatDay, formatInstant, relativeDayName, toLocalIso, weekdayDate, weekdayLabel } from './intlFormat';
import { timeLabel } from './timeLabel';
import { localMoment } from './reminders';
import { shiftDay } from './schedule';
import { listOf, repeatIntervalText } from './scheduleText';
import type { TaskReading } from './quickTaskLine';
import { taskPriorityLabel } from './taskPrioritySyntax';
import type { TaskDone } from './taskDoneSyntax';
import type { TaskReminder, TaskRepeat } from './taskReminderSyntax';

/**
 * Human-readable labels for per-checkbox reminders and their repeat rules.
 * Every date and time goes through `intlFormat.ts` / `timeLabel`, every word
 * comes from `shell` (`taskReminder.*` and `repeat.*`).
 */

function capitalize(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** Short day label: Today, Tomorrow, Yesterday, weekdayDate (same year), or date. */
export function taskReminderDayLabel(day: string, todayIso: string): string {
  if (day === todayIso) return capitalize(relativeDayName(0));
  if (day === shiftDay(todayIso, 1)) return capitalize(relativeDayName(1));
  if (day === shiftDay(todayIso, -1)) return capitalize(relativeDayName(-1));
  if (day.slice(0, 4) === todayIso.slice(0, 4)) return formatDay(day, 'weekdayDate');
  return formatDay(day, 'date');
}

/** Compact day label for ranges and split alert chips: Today/Tomorrow/Yesterday or "Dec 5". */
function compactTaskDayLabel(day: string, todayIso: string): string {
  if (day === todayIso) return capitalize(relativeDayName(0));
  if (day === shiftDay(todayIso, 1)) return capitalize(relativeDayName(1));
  if (day === shiftDay(todayIso, -1)) return capitalize(relativeDayName(-1));
  return formatDay(day, 'tile');
}

/** Date or start-to-due range label for a task, e.g. "Tomorrow" or "Dec 1 - Dec 5". */
export function formatTaskDateRangeLabel(r: TaskReminder, todayIso: string): string {
  if (r.start && r.start < r.day) {
    return `${compactTaskDayLabel(r.start, todayIso)} - ${compactTaskDayLabel(r.day, todayIso)}`;
  }
  return taskReminderDayLabel(r.day, todayIso);
}

/** Alert portion for a task chip when rendered separately, e.g. "9:00 AM" or "Dec 4, 9:00 AM". */
export function formatTaskAlertLabel(r: TaskReminder, todayIso: string): string {
  if (!r.time) return '';
  if (r.alertDay && r.alertDay !== r.day) {
    return `${compactTaskDayLabel(r.alertDay, todayIso)}, ${timeLabel(r.alertDay, r.time)}`;
  }
  return timeLabel(r.day, r.time);
}

/** Compact date (and optional alert time) label for a task pill, e.g. "Tomorrow",
 *  "Tomorrow, 9:00 AM", "Mon, Dec 1 - Fri, Dec 5", or "Mon, Dec 1 - Fri, Dec 5 · Thu, Dec 4, 9:00 AM". */
export function formatTaskReminderLabel(r: TaskReminder, todayIso: string): string {
  const datePart = formatTaskDateRangeLabel(r, todayIso);
  if (!r.time) return datePart;
  if (!r.start && (!r.alertDay || r.alertDay === r.day)) {
    return `${datePart}, ${timeLabel(r.day, r.time)}`;
  }
  return `${datePart} · ${formatTaskAlertLabel(r, todayIso)}`;
}

// Show the clock the saved task will actually use. In particular an offset
// can put its alert on a different day from the due date.
export function formatTaskReading({ raw, parsed, reminder, lossy }: TaskReading, t: TFunction, showTitle = true) {
  if (!raw) return showTitle ? t('shell:contextMenu.newTask') : '';
  if (lossy || !parsed.title.trim()) return [raw, t(lossy ? 'shell:standalone.lossy' : 'shell:standalone.unnamed')].join(' · ');
  const fields = parsed.parts.filter(p => p.kind === 'space' || p.kind === 'tag' || p.kind === 'folder');
  return [
    showTitle && parsed.title,
    reminder && formatTaskReminderLabel(reminder, toLocalIso(new Date())),
    reminder?.repeat && formatTaskRepeatLabel(reminder.repeat, t),
    parsed.priority && `${t(`shell:taskPriority.level.${parsed.priority}`)} (${taskPriorityLabel(parsed.priority)})`,
    ...fields.map(p => p.text),
  ].filter(Boolean).join(' · ');
}

const WORKWEEK_KEY = '1,2,3,4,5';

const UNIT_KEY = {
  d: 'day',
  w: 'week',
  m: 'month',
  y: 'year',
} as const;

/** Short repeat text for a reminder chip or summary row. */
export function formatTaskRepeatLabel(repeat: TaskRepeat, t: TFunction): string {
  if (repeat.mode === 'after') {
    const unit = t(`shell:repeat.units.${UNIT_KEY[repeat.unit]}`, { count: repeat.interval });
    return t('shell:taskReminder.afterDone', { count: repeat.interval, unit });
  }
  const n = repeat.interval;
  if (repeat.every === 'day') return repeatIntervalText(t, 'shell:repeat.dailySingle', 'shell:repeat.daily', { count: n });
  if (repeat.every === 'month') return repeatIntervalText(t, 'shell:taskReminder.everyMonth', 'shell:taskReminder.everyMonths', { count: n });
  if (repeat.every === 'year') return repeatIntervalText(t, 'shell:taskReminder.everyYear', 'shell:taskReminder.everyYears', { count: n });
  const days = repeat.weekdays?.length ? [...new Set(repeat.weekdays)].sort((a, b) => a - b) : [];
  if (n === 1 && days.join(',') === WORKWEEK_KEY) return t('shell:taskReminder.weekdaysShort');
  if (days.length > 0) {
    const names = listOf(days.map((w) => weekdayLabel(weekdayDate(w), 'short')));
    return repeatIntervalText(t, 'shell:repeat.weeklySingle', 'shell:repeat.weekly', { count: n, days: names });
  }
  return repeatIntervalText(t, 'shell:taskReminder.everyWeek', 'shell:taskReminder.everyWeeks', { count: n });
}

/**
 * When a checked task was done, short for its chip: "today", "yesterday", or
 * the day ("Nov 25", with the year when it is not this one). Goes into
 * `taskDone.label` ("Done {{when}}").
 */
export function taskDoneDayLabel(d: TaskDone, todayIso: string): string {
  if (d.day === todayIso) return relativeDayName(0);
  if (d.day === shiftDay(todayIso, -1)) return relativeDayName(-1);
  return formatDay(d.day, 'tile');
}

/** When a checked task was done, in full for its hover label and screen readers. */
export function taskDoneFullLabel(d: TaskDone): string {
  if (!d.time) return formatDay(d.day, 'date');
  const at = new Date(Number(d.day.slice(0, 4)), Number(d.day.slice(5, 7)) - 1, Number(d.day.slice(8, 10)));
  at.setHours(Number(d.time.slice(0, 2)), Number(d.time.slice(3, 5)), 0, 0);
  return formatInstant(at, 'dateTime');
}

export function isTaskReminderOverdue(r: TaskReminder, nowMs = Date.now(), byDay = true, today = toLocalIso(new Date(nowMs))): boolean {
  if (byDay || !r.time || (r.alertDay && r.alertDay !== r.day)) return r.day < today;
  return localMoment(r.day, r.time).getTime() < nowMs;
}
