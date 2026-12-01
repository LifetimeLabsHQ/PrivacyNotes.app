import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Calendar, CaretDown, CaretLeft, CaretRight, X } from './icons';
import { Button, IconButton } from './ui/Button';
import { Popover } from './ui/misc';
import { HoverLabel } from './HoverLabel';
import { FieldLabel } from './formFields';
import { addDays, addMonths, dayAtNoon, localeFirstWeekday, monthCells, toLocalIso } from './localDate';
import { useEscapeToClose } from './useEscapeToClose';
import { vaultExpiryStatus } from './vaultExpiry';

function sameMonth(a: string, b: string): boolean {
  return a.slice(0, 7) === b.slice(0, 7);
}

/**
 * Shared leaf expiration date picker used by both the web app's LoginForm /
 * SshKeyForm and the browser extension's Add/Edit Login / SSH sheets.
 *
 * Kept free of `intlFormat.ts` / `i18n.ts` / `MonthGrid.tsx` so the browser
 * extension bundles the exact same calendar popover without pulling all 22
 * full web locale catalogs. Web callers pass `formatDate` and `weekStart` so
 * the picker honors the user's synced Date format and First day of week.
 */
export function VaultExpiryDateField({
  day,
  locked = false,
  onDayChange,
  locale = 'en',
  formatDate,
  weekStart: weekStartProp,
  triggerClassName = '',
  popoverClassName = '',
}: {
  day: string | null;
  locked?: boolean;
  onDayChange: (day: string | null) => void;
  /** BCP-47 tag (web passes `intlLocale()`, extension passes its active i18n language). */
  locale?: string;
  formatDate?: (day: string) => string;
  weekStart?: number;
  triggerClassName?: string;
  popoverClassName?: string;
}) {
  const { t } = useTranslation('shell');
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLButtonElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const monthsRef = useRef<HTMLDivElement>(null);
  const movedRef = useRef(false);

  const today = toLocalIso(new Date());
  const [focus, setFocus] = useState(day ?? today);
  const [pickerYear, setPickerYear] = useState(() => dayAtNoon(day ?? today).getFullYear());

  const weekStart = weekStartProp ?? localeFirstWeekday(locale);
  const status = day ? vaultExpiryStatus(day, today) : null;

  const formatDayLabel = (iso: string) => {
    if (formatDate) return formatDate(iso);
    // date-ok: leaf component shared with the browser extension, which cannot import intlFormat.ts
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(dayAtNoon(iso));
  };

  const closePicker = () => {
    setPicking(false);
    titleRef.current?.focus();
  };

  // Push above the Popover's Escape handler while the Month/Year sub-picker is open
  // so Escape steps back to the day grid before closing the popover.
  useEscapeToClose(closePicker, open && !locked && picking);

  useEffect(() => {
    if (!open) {
      setPicking(false);
      return;
    }
    const base = day ?? today;
    setFocus(base);
    setPickerYear(dayAtNoon(base).getFullYear());
  }, [open, day, today]);

  useEffect(() => {
    if (!movedRef.current) return;
    movedRef.current = false;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${focus}"]`)?.focus();
  }, [focus]);

  useEffect(() => {
    if (!picking) return;
    const box = monthsRef.current;
    (box?.querySelector<HTMLButtonElement>('[aria-current="true"]') ?? box?.querySelector<HTMLButtonElement>('[data-month]'))?.focus();
  }, [picking]);

  const cells = useMemo(() => monthCells(focus, weekStart), [focus, weekStart]);

  // date-ok: month/year heading carries no day so no date-order setting applies
  const monthTitle = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(dayAtNoon(focus));
  // date-ok: weekday column initial carries no calendar date
  const narrowWeekdayFmt = useMemo(() => new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' }), [locale]);
  const weekdays = useMemo(
    () => Array.from({ length: 7 }, (_, i) => narrowWeekdayFmt.format(new Date(Date.UTC(2023, 0, 1 + ((weekStart + i) % 7))))),
    [narrowWeekdayFmt, weekStart],
  );
  // date-ok: month picker labels carry no day so no date-order setting applies
  const shortMonthFmt = useMemo(() => new Intl.DateTimeFormat(locale, { month: 'short' }), [locale]);
  // date-ok: month picker aria-labels carry no day so no date-order setting applies
  const longMonthFmt = useMemo(() => new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }), [locale]);

  const pick = (nextDay: string) => {
    onDayChange(nextDay);
    setOpen(false);
  };

  const onGridKeyDown = (e: React.KeyboardEvent) => {
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    const weekPos = (dayAtNoon(focus).getDay() - weekStart + 7) % 7;
    const step: Record<string, () => string> = {
      ArrowLeft: () => addDays(focus, rtl ? 1 : -1),
      ArrowRight: () => addDays(focus, rtl ? -1 : 1),
      ArrowUp: () => addDays(focus, -7),
      ArrowDown: () => addDays(focus, 7),
      PageUp: () => addMonths(focus, -1),
      PageDown: () => addMonths(focus, 1),
      Home: () => addDays(focus, -weekPos),
      End: () => addDays(focus, 6 - weekPos),
    };
    const next = step[e.key];
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    movedRef.current = true;
    setFocus(next());
  };

  const navBtn = 'inline-flex items-center justify-center w-7 h-7 [@media(hover:none)]:w-10 [@media(hover:none)]:h-10 rounded-md text-accent hover:bg-pn/5 transition';
  const shownDate = dayAtNoon(focus);
  const nowDate = new Date();

  return (
    <div>
      <FieldLabel icon={<Calendar />}>{t('vaultItem.fieldExpires')}</FieldLabel>
      <div className="flex items-center gap-1.5">
        <Button
          ref={triggerRef}
          variant="secondary"
          icon={<Calendar aria-hidden="true" />}
          disabled={locked}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className={`flex-1 justify-start ${triggerClassName}`.trim()}
        >
          <span className={day ? 'text-pn' : 'text-pn-muted'}>
            {day ? formatDayLabel(day) : t('vaultItem.expiryOptional')}
          </span>
        </Button>
        {day && !locked && (
          <IconButton
            label={t('vaultItem.clearExpiry')}
            onClick={() => onDayChange(null)}
          >
            <X aria-hidden="true" />
          </IconButton>
        )}
      </div>
      {status?.state === 'expired' && (
        <p className="mt-1 text-meta text-warning">{t('vaultItem.expiredHint')}</p>
      )}
      <Popover
        open={open && !locked}
        anchorRef={triggerRef}
        onClose={() => setOpen(false)}
        label={t('vaultItem.fieldExpires')}
        className={`w-72 p-2.5 ${popoverClassName}`.trim()}
      >
        <div className="w-full select-none">
          <div className="flex items-center justify-between min-w-0 mb-0.5">
            <HoverLabel label={t('monthGrid.pickMonthTip')} position="below-start" disabled={picking} className="flex min-w-0">
              <button
                ref={titleRef}
                type="button"
                onClick={() => {
                  setPickerYear(shownDate.getFullYear());
                  setPicking((p) => !p);
                }}
                aria-expanded={picking}
                aria-label={t('monthGrid.pickMonth', { month: monthTitle })}
                className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-md px-2 py-0.5 text-compact font-medium text-pn hover:bg-pn/5 transition"
              >
                <span aria-live="polite" className="min-w-0 truncate">{monthTitle}</span>
                <CaretDown aria-hidden="true" className={`shrink-0 text-accent transition-transform ${picking ? 'rotate-180' : ''}`} />
              </button>
            </HoverLabel>
            <div className={`flex shrink-0 items-center ${picking ? 'invisible' : ''}`}>
              <HoverLabel label={t('monthGrid.previousMonth')} position="below" disabled={picking}>
                <button
                  type="button"
                  onClick={() => setFocus(addMonths(focus, -1))}
                  aria-label={t('monthGrid.previousMonth')}
                  className={navBtn}
                >
                  <CaretLeft aria-hidden="true" />
                </button>
              </HoverLabel>
              <HoverLabel label={t('monthGrid.nextMonth')} position="below-end" disabled={picking}>
                <button
                  type="button"
                  onClick={() => setFocus(addMonths(focus, 1))}
                  aria-label={t('monthGrid.nextMonth')}
                  className={navBtn}
                >
                  <CaretRight aria-hidden="true" />
                </button>
              </HoverLabel>
            </div>
          </div>

          {picking ? (
            <div>
              <div className="flex shrink-0 items-center justify-between">
                <IconButton label={t('stats:wellness.pixels.prevYear')} onClick={() => setPickerYear((y) => y - 1)}>
                  <CaretLeft aria-hidden="true" />
                </IconButton>
                <span aria-live="polite" className="text-compact font-semibold text-pn tabular-nums">{pickerYear}</span>
                <IconButton label={t('stats:wellness.pixels.nextYear')} onClick={() => setPickerYear((y) => y + 1)}>
                  <CaretRight aria-hidden="true" />
                </IconButton>
              </div>
              <div ref={monthsRef} className="mt-1.5 grid grid-cols-3 gap-1.5">
                {Array.from({ length: 12 }, (_, m) => {
                  const date = new Date(pickerYear, m, 1, 12);
                  const isShown = pickerYear === shownDate.getFullYear() && m === shownDate.getMonth();
                  const isNow = pickerYear === nowDate.getFullYear() && m === nowDate.getMonth();
                  const tone = isShown
                    ? 'border-accent bg-accent/12 text-accent-strong font-semibold'
                    : isNow
                      ? 'border-accent/45 bg-surface-2 text-accent font-medium hover:border-accent hover:bg-accent/5'
                      : 'border-divider bg-track/40 text-pn hover:border-accent/45 hover:bg-accent/5';
                  return (
                    <button
                      key={m}
                      type="button"
                      data-month={m}
                      aria-current={isShown ? 'true' : undefined}
                      aria-label={longMonthFmt.format(date)}
                      onClick={() => {
                        setFocus(addMonths(focus, (pickerYear - shownDate.getFullYear()) * 12 + m - shownDate.getMonth()));
                        closePicker();
                      }}
                      className={`h-9 [@media(hover:none)]:h-11 rounded-md border text-compact transition outline-none focus-visible:ring-2 focus-visible:ring-accent ${tone}`}
                    >
                      {shortMonthFmt.format(date)}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div
              ref={gridRef}
              role="group"
              aria-label={monthTitle}
              onKeyDown={onGridKeyDown}
              className="grid grid-cols-7 gap-0.5 text-center"
            >
              {weekdays.map((w, i) => (
                <div key={i} aria-hidden="true" className="min-w-0 truncate text-meta text-pn-muted py-0.5">
                  {w}
                </div>
              ))}
              {cells.map((cellDay) => {
                const inMonth = sameMonth(cellDay, focus);
                const isToday = cellDay === today;
                const isSelected = cellDay === day;
                const cellTone = isSelected
                  ? 'bg-accent-fill text-white font-semibold'
                  : isToday
                    ? 'ring-[1.5px] ring-inset ring-accent text-accent font-semibold group-hover:bg-accent/10'
                    : `${inMonth ? 'text-pn' : 'text-pn-muted opacity-60'} group-hover:bg-pn/5`;
                return (
                  <button
                    key={cellDay}
                    type="button"
                    data-day={cellDay}
                    tabIndex={cellDay === focus ? 0 : -1}
                    aria-label={formatDayLabel(cellDay)}
                    aria-current={isToday ? 'date' : undefined}
                    aria-pressed={day !== null ? isSelected : undefined}
                    onClick={() => pick(cellDay)}
                    className="group min-w-0 flex items-center justify-center h-8 [@media(hover:none)]:h-10 outline-none rounded-lg"
                  >
                    <span className={`flex items-center justify-center w-full max-w-10 h-8 [@media(hover:none)]:h-9 rounded-lg text-compact tabular-nums transition group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-offset-1 group-focus-visible:outline-accent ${cellTone}`}>
                      {dayAtNoon(cellDay).getDate()}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </Popover>
    </div>
  );
}
