/**
 * Live calendar resolution and sorting for saved date counters.
 * Kept separate from `model.ts` so `dayCount.ts` never enters the boot path.
 */
import { calendarDiff, countdownProgress, nextYearlyDate, prevYearlyDate, type CalendarSpan } from '../dayCount';
import { liveDateCounters, type DateCounterDraft, type DateCounters, type SavedDateCounter } from './model';

export interface ResolvedDateCounter {
  effectiveDate: string;
  span: CalendarSpan;
  isToday: boolean;
  /** True when a non-repeating `until` counter's target date is already in the past. */
  passed: boolean;
  /** True when a `since` counter's start date is still in the future. */
  upcoming: boolean;
  /** 0..100 when a progress bar applies, else null. */
  progress: number | null;
}

/** Resolve live calendar span, rollover target date, and optional progress for `today`. */
export function resolveDateCounter(counter: DateCounterDraft, today: string): ResolvedDateCounter {
  if (counter.mode === 'until') {
    const effectiveDate = counter.repeatYearly ? nextYearlyDate(counter.date, today) : counter.date;
    const span = calendarDiff(today, effectiveDate);
    const passed = !counter.repeatYearly && effectiveDate < today;
    const isToday = effectiveDate === today;
    let progress: number | null = null;
    if (counter.showProgress) {
      const start = counter.repeatYearly ? prevYearlyDate(effectiveDate) : counter.startDate;
      if (start) progress = countdownProgress(start, effectiveDate, today);
    }
    return { effectiveDate, span, isToday, passed, upcoming: false, progress };
  }
  const effectiveDate = counter.date;
  const span = calendarDiff(effectiveDate, today);
  const isToday = effectiveDate === today;
  const upcoming = effectiveDate > today;
  return { effectiveDate, span, isToday, passed: false, upcoming, progress: null };
}

/** Live counters ordered for display: active upcoming `until` soonest first,
 *  then everything else alphabetically by name and id. */
export function sortedDateCounters(counters: DateCounters, today: string): SavedDateCounter[] {
  return liveDateCounters(counters).sort((a, b) => {
    const ra = resolveDateCounter(a, today);
    const rb = resolveDateCounter(b, today);
    const aActiveUntil = a.mode === 'until' && !ra.passed;
    const bActiveUntil = b.mode === 'until' && !rb.passed;
    if (aActiveUntil !== bActiveUntil) return aActiveUntil ? -1 : 1;
    if (aActiveUntil && bActiveUntil && ra.span.totalDays !== rb.span.totalDays) {
      return ra.span.totalDays - rb.span.totalDays;
    }
    return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  });
}
