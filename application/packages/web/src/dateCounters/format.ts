/**
 * Shared localized formatters for calendar spans (`dayCount.ts`) and saved
 * date counters (`dateCounters.ts`). Reused by `DayCountStrip`,
 * `DateCounterModal`, and the Home countdown widgets.
 */
import type { TFunction } from 'i18next';
import type { CalendarSpan } from '../dayCount';
import type { DateCounterDraft, DateCounterUnit } from './model';
import type { ResolvedDateCounter } from './resolve';
import { formatDay } from '../intlFormat';
import { intlLocale } from '../languages';

function joinParts(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.ListFormat === 'function') {
      return new Intl.ListFormat(intlLocale(), { style: 'long', type: 'conjunction' }).format(parts);
    }
  } catch {
    // Fall back when the runtime lacks ListFormat for the locale.
  }
  return parts.join(', ');
}

/** Format a calendar span as localized years, months, and days (at most
 *  `maxParts` non-zero units so long spans stay readable in narrow cards). */
export function formatCalendarSpan(
  span: CalendarSpan,
  t: TFunction<readonly ['shell', 'stats']>,
  maxParts = 2,
): string {
  if (span.totalDays === 0) return t('shell:backfillPopover.today');
  const parts: string[] = [];
  if (span.years > 0) parts.push(t('shell:calendar.count.years', { count: span.years }));
  if (span.months > 0 && parts.length < maxParts) parts.push(t('shell:calendar.count.months', { count: span.months }));
  if (span.days > 0 && parts.length < maxParts) parts.push(t('stats:wellness.units.days', { count: span.days }));
  if (!parts.length) return t('stats:wellness.units.days', { count: span.totalDays });
  return joinParts(parts);
}

/** Primary readout of a date counter in its chosen unit (`ymd`, `days`, `weeks`). */
export function formatDateCounterValue(
  span: CalendarSpan,
  unit: DateCounterUnit | undefined,
  t: TFunction<readonly ['shell', 'stats']>,
): string {
  if (span.totalDays === 0) return t('shell:backfillPopover.today');
  if (unit === 'days') return t('stats:wellness.units.days', { count: span.totalDays });
  if (unit === 'weeks') {
    if (span.weeks === 0) return t('stats:wellness.units.days', { count: span.totalDays });
    const weeks = t('shell:calendar.count.weeks', { count: span.weeks });
    if (!span.remDays) return weeks;
    return joinParts([weeks, t('stats:wellness.units.days', { count: span.remDays })]);
  }
  return formatCalendarSpan(span, t, 2);
}

/** Short status badge label and semantic tone for a resolved counter. */
export function dateCounterBadge(
  counter: DateCounterDraft,
  resolved: ResolvedDateCounter,
  t: TFunction<readonly ['shell', 'stats']>,
): { label: string; tone: 'info' | 'success' | 'warning' | 'neutral' } {
  if (resolved.isToday) return { label: t('shell:backfillPopover.today'), tone: 'success' };
  if (counter.mode === 'until') {
    if (resolved.passed) return { label: t('shell:dateCounter.badgePassed'), tone: 'warning' };
    if (counter.repeatYearly) return { label: t('shell:dateCounter.badgeYearly'), tone: 'info' };
    return { label: t('shell:dateCounter.badgeUntil'), tone: 'info' };
  }
  if (resolved.upcoming) return { label: t('shell:dateCounter.badgeUntil'), tone: 'info' };
  return { label: t('shell:dateCounter.modeSince'), tone: 'neutral' };
}

/** Date caption line under a counter readout (e.g. "Mar 4, 2027 · 65 days"). */
export function formatDateCounterMeta(
  counter: DateCounterDraft,
  resolved: ResolvedDateCounter,
  t: TFunction<readonly ['shell', 'stats']>,
): { dateText: string; daysText: string | null } {
  const dateText = formatDay(resolved.effectiveDate, 'date');
  const primaryIsDays =
    counter.unit === 'days' ||
    ((counter.unit ?? 'ymd') === 'ymd' && resolved.span.years === 0 && resolved.span.months === 0) ||
    (counter.unit === 'weeks' && resolved.span.weeks === 0);
  const daysText =
    resolved.span.totalDays > 0 && !primaryIsDays
      ? t('stats:wellness.units.days', { count: resolved.span.totalDays })
      : null;
  return { dateText, daysText };
}
