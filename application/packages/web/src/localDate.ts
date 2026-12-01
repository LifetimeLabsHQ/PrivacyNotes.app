/**
 * Local calendar days and clock times, with no imports, so the write path
 * (dayLedger.ts via notesRepo) and the medication math stay free of the i18n
 * chain that intlFormat.ts carries.
 */

/** Local calendar date as `YYYY-MM-DD`. Never UTC: an entry belongs to
 *  the day the writer is living, not to the day in Greenwich. */
export function toLocalIso(d: Date): string {
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A `YYYY-MM-DD` day as its local midnight. */
export function parseDay(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
}

/** Whole days from `older` to `newer`, both local ISO days; a daylight
 *  saving change never makes a gap of 2.96 days. */
export function daysApart(newer: string, older: string): number {
  return Math.round((parseDay(newer).getTime() - parseDay(older).getTime()) / 86_400_000);
}

/** `HH:MM` of an instant, local. */
export function hhmm(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** A local ISO day as a Date at noon, so a daylight-saving change never moves
 *  the day. Every calendar surface turns a day into a Date through here. */
export function dayAtNoon(day: string): Date {
  return new Date(`${day}T12:00:00`);
}

export function addDays(day: string, n: number): string {
  const d = dayAtNoon(day);
  d.setDate(d.getDate() + n);
  return toLocalIso(d);
}

/** The same day of the month `n` months away, clamped to the month's last day. */
export function addMonths(day: string, n: number): string {
  const d = dayAtNoon(day);
  const target = new Date(d.getFullYear(), d.getMonth() + n, 1, 12);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0, 12).getDate();
  target.setDate(Math.min(d.getDate(), last));
  return toLocalIso(target);
}

/** The locale's first day of the week, 0 = Sunday; Monday when unavailable. */
export function localeFirstWeekday(locale: string): number {
  try {
    const l = new Intl.Locale(locale) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    const first = l.getWeekInfo?.().firstDay ?? l.weekInfo?.firstDay;
    if (first) return first % 7;
  } catch {
    // An unknown tag falls through to the default.
  }
  return 1;
}

/** Six weeks of days around the month of `day`, so every month has the same height. */
export function monthCells(day: string, weekStart: number): string[] {
  const d = dayAtNoon(day);
  const first = new Date(d.getFullYear(), d.getMonth(), 1, 12);
  const start = addDays(toLocalIso(first), -((first.getDay() - weekStart + 7) % 7));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

/** The seven days of the week that holds `day`. */
export function weekCells(day: string, weekStart: number): string[] {
  const start = addDays(day, -((dayAtNoon(day).getDay() - weekStart + 7) % 7));
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}
