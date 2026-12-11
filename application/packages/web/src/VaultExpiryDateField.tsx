import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Calendar, CaretDown, CaretLeft, CaretRight, X } from './icons';
import { Button, IconButton } from './ui/Button';
import { Popover } from './ui/misc';
import { HoverLabel } from './HoverLabel';
import { FIELD_BUTTON, FIELD_CLASS, FieldLabel, NO_TEXT_ASSIST } from './formFields';
import {
  addDays,
  addMonths,
  dateOrderPlaceholder,
  dayAtNoon,
  formatOrderedIsoDay,
  localeDateOrder,
  localeFirstWeekday,
  monthCells,
  parseOrderedDayInput,
  toLocalIso,
  type NumericDateOrder,
} from './localDate';
import { useEscapeToClose } from './useEscapeToClose';
import { isValidExpiryDay, vaultExpiryStatus } from './vaultExpiry';

function sameMonth(a: string, b: string): boolean {
  return a.slice(0, 7) === b.slice(0, 7);
}

/**
 * Shared leaf calendar popover of `VaultExpiryDateField` and `DateInputField`
 * (web app + browser extension), free of `intlFormat.ts` and `MonthGrid.tsx`.
 */
function DateCalendarPopover({
  open,
  anchorRef,
  onClose,
  label,
  day,
  onPick,
  locale = 'en',
  formatDate,
  weekStart: weekStartProp,
  popoverClassName = '',
}: {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  label: string;
  day: string | null;
  onPick: (iso: string) => void;
  locale?: string;
  formatDate?: (day: string) => string;
  weekStart?: number;
  popoverClassName?: string;
}) {
  const { t } = useTranslation('shell');
  const [picking, setPicking] = useState(false);
  const titleRef = useRef<HTMLButtonElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const monthsRef = useRef<HTMLDivElement>(null);
  const movedRef = useRef(false);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const today = toLocalIso(new Date());
  const validDay = day && isValidExpiryDay(day) ? day : null;
  const [focus, setFocus] = useState(validDay ?? today);
  const [pickerYear, setPickerYear] = useState(() => dayAtNoon(validDay ?? today).getFullYear());
  const [yearDraft, setYearDraft] = useState(() => String(dayAtNoon(validDay ?? today).getFullYear()));

  const weekStart = weekStartProp ?? localeFirstWeekday(locale);

  const formatDayLabel = (iso: string) => {
    if (formatDate) return formatDate(iso);
    // date-ok: leaf component shared with the browser extension, which cannot import intlFormat.ts
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(dayAtNoon(iso));
  };

  const setYear = (next: number) => {
    const clamped = Math.max(1000, Math.min(9999, next));
    setPickerYear(clamped);
    setYearDraft(String(clamped));
  };

  const closePicker = () => {
    setPicking(false);
    titleRef.current?.focus();
  };

  // Push above the Popover's Escape handler while the Month/Year sub-picker is open
  // so Escape steps back to the day grid before closing the popover.
  const pickerIsTop = useEscapeToClose(closePicker, open && picking);
  // That entry also makes the Popover skip its outside-click check, so while
  // picking, a press outside the panel closes the popover here instead.
  useEffect(() => {
    if (!open || !picking) return;
    const down = (e: PointerEvent) => {
      // A dialog opened on top owns the press, as in Popover.
      if (!pickerIsTop()) return;
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || anchorRef.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [open, picking, onClose, anchorRef, pickerIsTop]);

  useEffect(() => {
    if (!open) {
      setPicking(false);
      return;
    }
    const base = validDay ?? today;
    setFocus(base);
    const y = dayAtNoon(base).getFullYear();
    setPickerYear(y);
    setYearDraft(String(y));
  }, [open, validDay, today]);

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
    <Popover
      open={open}
      anchorRef={anchorRef}
      onClose={onClose}
      label={label}
      panelRef={panelRef}
      className={`w-72 p-2.5 ${popoverClassName}`.trim()}
    >
      <div className="w-full select-none">
        <div className="flex items-center justify-between min-w-0 mb-0.5">
          <HoverLabel label={t('monthGrid.pickMonthTip')} position="below-start" disabled={picking} className="flex min-w-0">
            <button
              ref={titleRef}
              type="button"
              onClick={() => {
                setYear(shownDate.getFullYear());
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
              <IconButton label={t('stats:wellness.pixels.prevYear')} onClick={() => setYear(pickerYear - 1)}>
                <CaretLeft aria-hidden="true" />
              </IconButton>
              <input
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={yearDraft}
                aria-label={t('monthGrid.pickMonthTip')}
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
                  setYearDraft(digits);
                  if (digits.length === 4) {
                    const n = Number(digits);
                    if (n >= 1000 && n <= 9999) setPickerYear(n);
                  }
                }}
                onBlur={() => setYearDraft(String(pickerYear))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    setYearDraft(String(pickerYear));
                  }
                  e.stopPropagation();
                }}
                dir="ltr"
                {...NO_TEXT_ASSIST}
                className="w-16 text-center text-compact font-semibold text-pn tabular-nums bg-transparent py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-accent"
              />
              <IconButton label={t('stats:wellness.pixels.nextYear')} onClick={() => setYear(pickerYear + 1)}>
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
              const isSelected = cellDay === validDay;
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
                  aria-pressed={validDay !== null ? isSelected : undefined}
                  onClick={() => onPick(cellDay)}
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
  );
}

/**
 * Shared leaf type-and-pick date input (web app + browser extension). Native
 * date inputs ignore Settings > Calendar > Date & Time, so this shows and
 * parses the user's `dateOrder` and always accepts unambiguous ISO
 * `YYYY-MM-DD`. Pairs with `DateCalendarPopover` for picking.
 */
export function DateInputField({
  value,
  onChange,
  disabled = false,
  ariaLabel,
  dateOrder,
  locale = 'en',
  formatDate,
  weekStart,
  popoverClassName = '',
}: {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  ariaLabel?: string;
  /** Resolved numeric order from `effectiveDateOrder()` (web) or `localeDateOrder()` fallback. */
  dateOrder?: NumericDateOrder;
  locale?: string;
  formatDate?: (day: string) => string;
  weekStart?: number;
  popoverClassName?: string;
}) {
  const { t } = useTranslation('shell');
  const order = dateOrder ?? localeDateOrder(locale);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const lastCommittedRef = useRef(value);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // Clear local draft when the host switches items or updates value externally.
  useEffect(() => {
    if (value !== lastCommittedRef.current) {
      lastCommittedRef.current = value;
      setDraft(null);
    }
  }, [value]);

  const commit = (raw: string | null) => {
    if (raw === null) return;
    const trimmed = raw.trim();
    if (!trimmed) {
      lastCommittedRef.current = '';
      if (value !== '') onChange('');
      setDraft(null);
      return;
    }
    const parsed = parseOrderedDayInput(trimmed, order);
    if (parsed) {
      lastCommittedRef.current = parsed;
      if (parsed !== value) onChange(parsed);
    }
    setDraft(null);
  };

  const label = ariaLabel ?? t('taskReminder.pickDateTime');

  return (
    <>
      <div className="flex gap-1.5">
        <input
          type="text"
          dir="ltr"
          value={draft ?? formatOrderedIsoDay(value, order)}
          onChange={(e) => {
            const raw = e.target.value;
            setDraft(raw);
            if (!raw.trim()) {
              lastCommittedRef.current = '';
              if (value !== '') onChange('');
              return;
            }
            const parsed = parseOrderedDayInput(raw, order);
            if (parsed) {
              lastCommittedRef.current = parsed;
              if (parsed !== value) onChange(parsed);
            }
          }}
          onBlur={() => commit(draft)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit(draft);
            }
          }}
          placeholder={dateOrderPlaceholder(order)}
          aria-label={ariaLabel}
          disabled={disabled}
          inputMode="numeric"
          autoComplete="off"
          {...NO_TEXT_ASSIST}
          className={`${FIELD_CLASS} tabular-nums`}
        />
        {!disabled && (
          <HoverLabel label={t('taskReminder.pickDateTime')} position="above">
            <button
              ref={triggerRef}
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-label={t('taskReminder.pickDateTime')}
              aria-expanded={open}
              className={FIELD_BUTTON}
            >
              <Calendar aria-hidden="true" />
            </button>
          </HoverLabel>
        )}
      </div>
      <DateCalendarPopover
        open={open && !disabled}
        anchorRef={triggerRef}
        onClose={() => setOpen(false)}
        label={label}
        day={value || null}
        onPick={(nextDay) => {
          lastCommittedRef.current = nextDay;
          setDraft(null);
          onChange(nextDay);
          setOpen(false);
        }}
        locale={locale}
        formatDate={formatDate}
        weekStart={weekStart}
        popoverClassName={popoverClassName}
      />
    </>
  );
}

/**
 * Shared leaf expiration date picker (web LoginForm / SshKeyForm and the
 * extension's login / SSH sheets). Kept free of `intlFormat.ts` / `i18n.ts` /
 * `MonthGrid.tsx` so the extension does not bundle the web locale catalogs.
 * Web callers pass `formatDate` and `weekStart` for the user's settings.
 */
export function VaultExpiryDateField({
  day,
  locked = false,
  onDayChange,
  locale = 'en',
  formatDate,
  weekStart,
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
  const triggerRef = useRef<HTMLButtonElement>(null);

  const today = toLocalIso(new Date());
  const status = day ? vaultExpiryStatus(day, today) : null;

  const formatDayLabel = (iso: string) => {
    if (formatDate) return formatDate(iso);
    // date-ok: leaf component shared with the browser extension, which cannot import intlFormat.ts
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(dayAtNoon(iso));
  };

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
      <DateCalendarPopover
        open={open && !locked}
        anchorRef={triggerRef}
        onClose={() => setOpen(false)}
        label={t('vaultItem.fieldExpires')}
        day={day}
        onPick={(nextDay) => {
          onDayChange(nextDay);
          setOpen(false);
        }}
        locale={locale}
        formatDate={formatDate}
        weekStart={weekStart}
        popoverClassName={popoverClassName}
      />
    </div>
  );
}
