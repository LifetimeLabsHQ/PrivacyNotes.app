import type { TFunction } from 'i18next';
import i18n, { activeLocale } from './i18n';
import { formatDay, weekdayDate, weekdayLabel } from './intlFormat';
import { intlLocale } from './languages';
import { isLastDayOfMonth, isLastWeekdayOfMonth, isMonthlyLastDay, isTime, minutesOf, nthOf, weekdayOf, type Alert, type Repeat, type Schedule } from './schedule';
import { timeLabel } from './timeLabel';

/**
 * The words of a schedule: the repeat presets computed from the item's own day (the Google list), the
 * sentence a repeat reads as, the label of an alert, and the one-line summary under the Schedule view and
 * in the quick add. Dates and times go through `intlFormat.ts`, words from the `shell` catalog (`t` is bound to it).
 */

export function documentScheduleKey(type: string) {
  if (type === 'journal') return 'noteOptionsMenu.entryDate';
  if (type === 'task') return 'standalone.listSchedule';
  if (type === 'note') return 'standalone.noteSchedule';
  return 'noteOptionsMenu.schedule';
}

function weekdayName(w: number, width: 'long' | 'short' = 'long'): string {
  return weekdayLabel(weekdayDate(w), width);
}

/** Items joined as the app language joins a list: "a, b and c". */
export function listOf(items: string[]): string {
  try {
    return new Intl.ListFormat(intlLocale(), { type: 'conjunction' }).format(items);
  } catch {
    return items.join(', ');
  }
}

/** The ordinal word of an Nth weekday: first, second, third, fourth, last. */
function nthWord(nth: number, t: TFunction): string {
  return t(nth === -1 ? 'repeat.nth.last' : `repeat.nth.${nth}`);
}

const WORKWEEK = [1, 2, 3, 4, 5];

/**
 * Pick the explicit singular key on interval 1 when the active locale carries it, falling back to the
 * plural key so locales awaiting translation keep their `_one` text instead of dropping to English.
 * Needed for locales without a CLDR `one` plural (zh-CN, zh-TW, ja, ko, th) and Slavic ones where `one` fires on 21.
 */
export function repeatIntervalText(
  t: TFunction,
  singleKey: string,
  pluralKey: string,
  opts: Record<string, unknown> & { count: number },
): string {
  if (opts.count === 1) {
    const bare = singleKey.includes(':') ? singleKey.slice(singleKey.indexOf(':') + 1) : singleKey;
    const lng = activeLocale();
    if (i18n.exists(bare, { ns: 'shell', lng, fallbackLng: false })) {
      return t(singleKey, opts);
    }
  }
  return t(pluralKey, opts);
}

/** A repeat read as one sentence, its end included. */
export function describeRepeat(r: Repeat, day: string, t: TFunction): string {
  const count = r.interval;
  let rule: string;
  if (r.every === 'day') rule = repeatIntervalText(t, 'repeat.dailySingle', 'repeat.daily', { count });
  else if (r.every === 'week') {
    const days = [...new Set(r.weekdays?.length ? r.weekdays : [weekdayOf(day)])].sort((a, b) => a - b);
    rule = count === 1 && days.join() === WORKWEEK.join()
      ? t('repeat.weekdays')
      : repeatIntervalText(t, 'repeat.weeklySingle', 'repeat.weekly', { count, days: listOf(days.map((w) => weekdayName(w))) });
  } else if (r.every === 'month') {
    rule = r.monthly === 'weekday'
      ? repeatIntervalText(t, 'repeat.monthlyNthSingle', 'repeat.monthlyNth', { count, nth: nthWord(r.nth ?? (nthOf(day) > 4 ? -1 : nthOf(day)), t), weekday: weekdayName(weekdayOf(day)) })
      : isMonthlyLastDay(r)
        ? repeatIntervalText(t, 'repeat.monthlyLastDaySingle', 'repeat.monthlyLastDay', { count })
        : repeatIntervalText(t, 'repeat.monthlyDaySingle', 'repeat.monthlyDay', { count, day: Number(day.slice(8, 10)) });
  } else rule = repeatIntervalText(t, 'repeat.yearlySingle', 'repeat.yearly', { count, date: formatDay(day, 'dayMonth') });
  if (r.until) return t('repeat.withUntil', { rule, date: formatDay(r.until, 'date') });
  if (r.count) return t('repeat.withCount', { rule, count: r.count });
  return rule;
}

/** The presets of the Repeat view, computed from the day: never, daily,
 *  weekdays, weekly, every two weeks, monthly on the day, monthly on the last
 *  day (when the day is the end of its month), monthly on the Nth weekday (the
 *  last one when the day is the last), yearly. */
export function repeatPresets(day: string): { key: string; repeat: Repeat | null }[] {
  const nth = isLastWeekdayOfMonth(day) && nthOf(day) >= 4 ? -1 : (nthOf(day) as 1 | 2 | 3 | 4);
  return [
    { key: 'never', repeat: null },
    { key: 'daily', repeat: { every: 'day', interval: 1 } },
    { key: 'weekdays', repeat: { every: 'week', interval: 1, weekdays: WORKWEEK } },
    { key: 'weekly', repeat: { every: 'week', interval: 1 } },
    { key: 'biweekly', repeat: { every: 'week', interval: 2 } },
    { key: 'monthlyDay', repeat: { every: 'month', interval: 1, monthly: 'day' } },
    ...(isLastDayOfMonth(day)
      ? [{ key: 'monthlyLastDay', repeat: { every: 'month' as const, interval: 1, monthly: 'day' as const, nth: -1 as const } }]
      : []),
    { key: 'monthlyNth', repeat: { every: 'month', interval: 1, monthly: 'weekday', nth } },
    { key: 'yearly', repeat: { every: 'year', interval: 1 } },
  ];
}

/** The change a Repeat preset makes: none when it is the rule already, so
 *  picking it again writes nothing; otherwise the preset with the series' end
 *  and skipped days kept. */
export function presetEdit(preset: Repeat | null, current: Repeat | null): { repeat: Repeat | null } | null {
  if (sameRule(current, preset)) return null;
  if (!preset) return { repeat: null };
  return {
    repeat: {
      ...preset,
      ...(current?.until ? { until: current.until } : {}),
      ...(current?.count ? { count: current.count } : {}),
      ...(current?.skip?.length ? { skip: current.skip } : {}),
    },
  };
}

/** Whether two repeats are the same rule (the end and the skipped days aside). */
export function sameRule(a: Repeat | undefined | null, b: Repeat | undefined | null): boolean {
  if (!a || !b) return !a && !b;
  const norm = (r: Repeat) => JSON.stringify([r.every, r.interval, [...(r.weekdays ?? [])].sort(), r.monthly ?? 'day', r.nth ?? null]);
  return norm(a) === norm(b);
}

/** The alerts a timed item offers, in minutes before. */
export const TIMED_ALERTS = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080] as const;
/** The alerts an all-day item offers, in days before, at the default time. */
export const ALL_DAY_ALERTS = [0, 1, 2, 7] as const;

const FALLBACK_ALL_DAY_ALERT_AT = '09:00';

/** Resolve the initial alert time for an all-day item or task reminder picker:
 *  reads Settings > Calendar > Default alerts > All-day items (`alertAllDay.at`),
 *  falling back to `09:00` when that setting is None or invalid. */
export function defaultAllDayAlertAt(calendar?: { alertAllDay?: { days?: number; at: string } | null } | null): string {
  const at = calendar?.alertAllDay?.at;
  return at && isTime(at) ? at : FALLBACK_ALL_DAY_ALERT_AT;
}

/** One alert in words: "10 minutes before", "1 day before at 09:00", or "Thu, Dec 4, 9:00 AM". */
export function alertLabel(a: Alert, day: string, t: TFunction): string {
  if ('before' in a) {
    const m = a.before;
    if (m === 0) return t('alerts.atTime');
    if (m % 10080 === 0) return t('alerts.weeksBefore', { count: m / 10080 });
    if (m % 1440 === 0) return t('alerts.daysBefore', { count: m / 1440 });
    if (m % 60 === 0) return t('alerts.hoursBefore', { count: m / 60 });
    return t('alerts.minutesBefore', { count: m });
  }
  if ('on' in a) {
    return `${formatDay(a.on, 'weekdayDate')}, ${timeLabel(a.on, a.at)}`;
  }
  const at = timeLabel(day, a.at);
  return a.days === 0 ? t('alerts.onDayAt', { time: at }) : t('alerts.daysBeforeAt', { count: a.days, time: at });
}

/** The alerts in a row's value: the first, and "+N" for the rest. */
export function alertsSummary(alerts: readonly Alert[] | undefined, day: string, t: TFunction): string {
  if (!alerts?.length) return t('alerts.none');
  const first = alertLabel(alerts[0]!, day, t);
  return alerts.length > 1 ? `${first} +${alerts.length - 1}` : first;
}

/** "1 h 30 min" in the app language, or nothing for an untimed or zero span. */
export function formatDuration(start: string | undefined, end: string | undefined): string {
  if (!start || !end) return '';
  const total = (minutesOf(end) - minutesOf(start) + 1440) % 1440;
  if (!total) return '';
  const unit = (u: 'hour' | 'minute', n: number) =>
    new Intl.NumberFormat(intlLocale(), { style: 'unit', unit: u, unitDisplay: 'short' }).format(n);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return [h ? unit('hour', h) : '', m ? unit('minute', m) : ''].filter(Boolean).join(' ');
}

/** The time range of a schedule in words: "15:00 - 16:00", or "All day". */
function timeRange(s: Pick<Schedule, 'time' | 'timeEnd'>, day: string, t: TFunction): string {
  if (!s.time) return t('calendar.allDay');
  return s.timeEnd ? `${timeLabel(day, s.time)} - ${timeLabel(day, s.timeEnd)}` : timeLabel(day, s.time);
}

/** One line: the day (and end day), the time, the repeat. */
export function describeSchedule(s: Schedule, t: TFunction): string {
  const parts = [s.end ? `${formatDay(s.day, 'weekdayDate')} - ${formatDay(s.end, 'weekdayDate')}` : formatDay(s.day, 'weekdayDate')];
  if (s.time) parts.push(timeRange(s, s.day, t));
  if (s.repeat) parts.push(describeRepeat(s.repeat, s.day, t));
  if (s.alerts?.length) parts.push(alertsSummary(s.alerts, s.day, t));
  return parts.join(' · ');
}

/** Minutes an alert fires before an item's start, for sorting the list. */
export function alertOrder(a: Alert): number {
  if ('before' in a) return a.before;
  if ('on' in a) return 1_000_000 + minutesOf(a.at);
  return a.days * 1440 + (1440 - minutesOf(a.at));
}
