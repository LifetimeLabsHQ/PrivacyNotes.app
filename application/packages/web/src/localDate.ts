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

/** A repeated hour uses its first occurrence. Inside a daylight-saving
 *  gap, fire at the first valid minute after the clock jumps. */
export function localMoment(day: string, time: string): Date {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7)) - 1;
  const d = Number(day.slice(8, 10));
  const h = Number(time.slice(0, 2));
  const mi = Number(time.slice(3, 5));
  const at = new Date(y, m, d, h, mi);
  if (at.getHours() === h && at.getMinutes() === mi) return at;
  // The engine skips forward by the gap. Walk back to the first minute
  // that still has the new offset.
  const off = at.getTimezoneOffset();
  let x = at.getTime();
  while (new Date(x - 60_000).getTimezoneOffset() === off) x -= 60_000;
  return new Date(x);
}

/** A timer or a wake-up can run a little behind. */
export function alertExpired(at: number, now: number) {
  return at < now - 60_000;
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

/** Concrete numeric date order for text inputs and placeholders. */
export type NumericDateOrder = 'dmy' | 'mdy' | 'ymd';

/** Detect a locale tag's numeric date order ('dmy', 'mdy', or 'ymd'). */
export function localeDateOrder(locale: string): NumericDateOrder {
  try {
    // date-ok: reads part order only, never displays a formatted date
    const order = new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: 'numeric' })
      .formatToParts(new Date(2026, 9, 6, 12))
      .filter((p) => p.type === 'day' || p.type === 'month' || p.type === 'year')
      .map((p) => p.type[0])
      .join('');
    if (order === 'mdy' || order === 'ymd' || order === 'dmy') return order;
  } catch {
    // Unknown locale tag falls through to the default.
  }
  return 'dmy';
}

/** Human-readable numeric placeholder matching the active date order. */
export function dateOrderPlaceholder(order: NumericDateOrder): string {
  return order === 'mdy' ? 'mm/dd/yyyy' : order === 'ymd' ? 'yyyy-mm-dd' : 'dd/mm/yyyy';
}

const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Format a stored `YYYY-MM-DD` day for a text date input in the user's chosen order.
 *  Non-ISO legacy/imported strings pass through untouched so nothing is lost. */
export function formatOrderedIsoDay(iso: string, order: NumericDateOrder): string {
  const m = ISO_DAY_RE.exec(iso.trim());
  if (!m) return iso;
  const [, y, mo, d] = m;
  if (order === 'mdy') return `${mo}/${d}/${y}`;
  if (order === 'ymd') return `${y}-${mo}-${d}`;
  return `${d}/${mo}/${y}`;
}

/** Parse a typed date string using the active order (and always accepting unambiguous
 *  ISO `YYYY-MM-DD` with a 4-digit year first). Returns canonical `YYYY-MM-DD` or null. */
export function parseOrderedDayInput(raw: string, order: NumericDateOrder): string | null {
  const s = raw.trim();
  if (!s) return null;
  const parts = s.split(/[/.\-\s]+/);
  if (parts.length !== 3 || parts.some((p) => !/^\d+$/.test(p))) return null;
  let yStr: string;
  let mStr: string;
  let dStr: string;
  if (parts[0]!.length === 4) {
    // Unambiguous ISO year-first form works in every order.
    [yStr, mStr, dStr] = parts as [string, string, string];
  } else if (order === 'mdy') {
    [mStr, dStr, yStr] = parts as [string, string, string];
  } else if (order === 'ymd') {
    [yStr, mStr, dStr] = parts as [string, string, string];
  } else {
    [dStr, mStr, yStr] = parts as [string, string, string];
  }
  if (yStr.length !== 4 || mStr.length > 2 || dStr.length > 2) return null;
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (y < 1000 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const check = new Date(y, m - 1, d, 12);
  if (check.getFullYear() !== y || check.getMonth() !== m - 1 || check.getDate() !== d) return null;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
