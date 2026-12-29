import { dayNumber, daysInMonth, isoOf, shiftDay } from './schedule.ts';

/**
 * The calendar's day counter: the earlier day counts and the later one does
 * not, so a day to the next is 1 day. With `both` the later day counts too:
 * Monday to Friday is 4 days, or 5 with it.
 */

/** The count the calendar shows: `to` is null until a day is picked; `end`
 *  is the day a click in the grid or a typed number moves. While `picking`,
 *  the day under the pointer previews the moving day; a click locks it, and
 *  a press on the From or To tile previews again. */
export type DayCountState = { from: string; to: string | null; end: 'from' | 'to'; picking: boolean };

export type DayCount = {
  days: number;
  /** Monday to Friday only, among the days that count. */
  workdays: number;
  /** `days` as whole weeks and the days left over. */
  weeks: number;
  rest: number;
  /** 1 when `to` is after `from`, -1 when before, 0 on the same day. */
  dir: -1 | 0 | 1;
};

export type CalendarSpan = {
  years: number;
  months: number;
  days: number;
  totalDays: number;
  weeks: number;
  remDays: number;
  /** 1 when `to` is after `from`, -1 when before, 0 on the same day. */
  dir: -1 | 0 | 1;
};

function parseCalendarParts(iso: string): [number, number, number] {
  return [Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), Number(iso.slice(8, 10))];
}

function addMonthsClamped(iso: string, deltaMonths: number): string {
  const [y, m, d] = parseCalendarParts(iso);
  const total = y * 12 + (m - 1) + deltaMonths;
  const ny = Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12 + 1;
  const nd = Math.min(d, daysInMonth(ny, nm));
  return isoOf(ny, nm, nd);
}

/** Exact calendar difference between two ISO local dates (`YYYY-MM-DD`).
 *  Uses clamped month advances so short months and leap years never yield
 *  negative days or approximate 30-day drift. */
export function calendarDiff(from: string, to: string, both = false): CalendarSpan {
  const a = dayNumber(from);
  const b = dayNumber(to);
  const dir = Math.sign(b - a) as -1 | 0 | 1;
  const loIso = a <= b ? from : to;
  const hiIso = a <= b ? to : from;
  const endIso = both ? shiftDay(hiIso, 1) : hiIso;
  const totalDays = Math.max(0, dayNumber(endIso) - dayNumber(loIso));
  const [sy, sm] = parseCalendarParts(loIso);
  const [ey, em] = parseCalendarParts(endIso);
  let totalMonths = Math.max(0, (ey - sy) * 12 + (em - sm));
  let anchor = addMonthsClamped(loIso, totalMonths);
  while (anchor > endIso && totalMonths > 0) {
    totalMonths -= 1;
    anchor = addMonthsClamped(loIso, totalMonths);
  }
  const days = Math.max(0, dayNumber(endIso) - dayNumber(anchor));
  return {
    years: Math.floor(totalMonths / 12),
    months: totalMonths % 12,
    days,
    totalDays,
    weeks: Math.floor(totalDays / 7),
    remDays: totalDays % 7,
    dir,
  };
}

/** The next occurrence of `iso`'s month and day on or after `today`, clamping
 *  February 29 to February 28 in non-leap years. */
export function nextYearlyDate(iso: string, today: string): string {
  const [, m, d] = parseCalendarParts(iso);
  const [ty] = parseCalendarParts(today);
  const thisYear = isoOf(ty, m, Math.min(d, daysInMonth(ty, m)));
  if (thisYear >= today) return thisYear;
  const nextYear = ty + 1;
  return isoOf(nextYear, m, Math.min(d, daysInMonth(nextYear, m)));
}

/** One year before `iso` on the same month and day (Feb 29 clamps to Feb 28). */
export function prevYearlyDate(iso: string): string {
  const [y, m, d] = parseCalendarParts(iso);
  const prevYear = y - 1;
  return isoOf(prevYear, m, Math.min(d, daysInMonth(prevYear, m)));
}

/** Percentage (0..100) elapsed from `startDate` to `targetDate` as of `today`,
 *  or null when the window is empty or inverted. */
export function countdownProgress(startDate: string, targetDate: string, today: string): number | null {
  const start = dayNumber(startDate);
  const target = dayNumber(targetDate);
  const span = target - start;
  if (span <= 0) return null;
  const elapsed = dayNumber(today) - start;
  return Math.max(0, Math.min(100, Math.round((elapsed / span) * 100)));
}

/** Monday to Friday in the day numbers after `lo` up to and with `hi`. Day
 *  number 0 (1970-01-01) was a Thursday. */
function workdaysAfter(lo: number, hi: number): number {
  const weeks = Math.floor((hi - lo) / 7);
  let n = weeks * 5;
  for (let d = lo + 1 + weeks * 7; d <= hi; d++) {
    const weekday = (((d + 4) % 7) + 7) % 7;
    if (weekday !== 0 && weekday !== 6) n++;
  }
  return n;
}

export function countDays(from: string, to: string, both = false): DayCount {
  const a = dayNumber(from);
  const b = dayNumber(to);
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const days = hi - lo + (both ? 1 : 0);
  return {
    days,
    // The same days the count counts: from the earlier day, up to the later
    // one, with it only with `both`.
    workdays: workdaysAfter(lo - 1, both ? hi : hi - 1),
    weeks: Math.floor(days / 7),
    rest: days % 7,
    dir: Math.sign(b - a) as -1 | 0 | 1,
  };
}

/** The day `days` away from `anchor` in direction `dir`, so that counting
 *  from the anchor to it gives `days` again. With `both`, 1 day is the
 *  anchor itself. */
export function dayAfterCount(anchor: string, days: number, both: boolean, dir: 1 | -1): string {
  const span = both ? Math.max(0, days - 1) : Math.max(0, days);
  return shiftDay(anchor, dir * span);
}

// ── The counter's steps ──────────────────────────────────────────────
// Each user action is one function from the count before to the count
// after, so a test checks every step without a browser.

/** A count opened with no day picked yet (the tool, "Count days from
 *  here"): the pointer previews the To day. Opened on two days (Ninja, a
 *  shift-click): locked. */
export function startCount(from: string, to: string | null = null): DayCountState {
  return { from, to, end: 'to', picking: to === null };
}

/** A click on a day: the moving day goes there and locks. With no count open
 *  (a shift-click), a count from today to that day. A From picked while To
 *  is still empty hands the preview on to To, so the next click sets it. */
export function pickDay(count: DayCountState | null, day: string, today: string): DayCountState {
  if (!count) return startCount(today, day);
  if (count.end === 'from' && count.to === null) return { from: day, to: null, end: 'to', picking: true };
  return { ...count, [count.end]: day, picking: false };
}

/** A press on the From or To tile: that day moves, previewed again. */
export function chooseEnd(count: DayCountState, end: 'from' | 'to'): DayCountState {
  return { ...count, end, picking: true };
}

/** A typed count, or the stepper's minus and plus: the moving day goes that
 *  many days from the other one, on the side it lies now (forward when the
 *  two are the same day or To is empty). */
export function typeDays(count: DayCountState, days: number, both: boolean): DayCountState {
  const end = count.to ? count.end : 'to';
  const anchor = end === 'to' ? count.from : (count.to as string);
  const current = end === 'to' ? count.to : count.from;
  const dir = current && dayNumber(current) < dayNumber(anchor) ? -1 : 1;
  return { ...count, end, [end]: dayAfterCount(anchor, days, both, dir), picking: false };
}

/** Swap: the two days trade places; the same tile stays pressed. */
export function swapDays(count: DayCountState): DayCountState {
  return count.to ? { from: count.to, to: count.from, end: count.end, picking: false } : count;
}

/** What the screen shows: the moving day replaced by `hover` while picking,
 *  the earlier and the later day, and the moving and the other day. */
export function shownCount(count: DayCountState, hover: string | null) {
  const preview = count.picking ? hover : null;
  const from = count.end === 'from' && preview ? preview : count.from;
  const to = count.end === 'to' && preview ? preview : count.to;
  const lo = to && to < from ? to : from;
  const hi = to && to > from ? to : from;
  return { preview, from, to, lo, hi, moving: count.end === 'from' ? from : to, anchor: count.end === 'from' ? to : from };
}

