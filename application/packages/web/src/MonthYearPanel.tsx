import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CaretDown, CaretLeft, CaretRight } from './icons';
import { IconButton } from './ui';
import { addMonths, dayAtNoon } from './localDate';
import { intlLocale } from './languages';
import { TOUCH_ACTIVE_PILL, TOUCH_ROW } from './touchTarget';
import { useEscapeToClose } from './useEscapeToClose';
import { useWheelStep } from './calendarStep';

const YEAR_PAGE_SIZE = 12;
const MIN_YEAR = 1000;
const MAX_YEAR = 9999;

/** First year of the 12-year page holding `y`, anchored on 2020 (2020-2031). */
function yearPageStart(y: number): number {
  const offset = (((y - 2020) % YEAR_PAGE_SIZE) + YEAR_PAGE_SIZE) % YEAR_PAGE_SIZE;
  return Math.max(MIN_YEAR, Math.min(MAX_YEAR - YEAR_PAGE_SIZE + 1, y - offset));
}

function tileTone(isShown: boolean, isNow: boolean) {
  if (isShown) return 'border-accent bg-accent/12 text-accent-strong font-semibold';
  if (isNow) return 'border-accent/45 bg-surface-2 text-accent font-medium hover:border-accent hover:bg-accent/5';
  return 'border-divider bg-track/40 text-pn hover:border-accent/45 hover:bg-accent/5';
}

/**
 * Month/year jump panel opened by a MonthGrid or CalendarHeader title caret.
 * Tapping the year pill swaps the 12 months for 12 years in place so jumping
 * decades never shifts the popover or sheet; picks keep the day of month.
 */
export function MonthYearPanel({
  focus,
  maxDay,
  onPick,
  onMove,
  onClose,
  canWheel,
  wheelStep = true,
  fill = false,
}: {
  focus: string;
  maxDay?: string;
  onPick: (day: string) => void;
  onMove: (day: string) => void;
  onClose: () => void;
  canWheel: (el: HTMLElement) => boolean;
  wheelStep?: boolean;
  fill?: boolean;
}) {
  const { t } = useTranslation('shell');
  const locale = intlLocale();
  const shown = dayAtNoon(focus);
  const now = new Date();
  const maxYear = maxDay ? Number(maxDay.slice(0, 4)) : MAX_YEAR;
  const maxMonth = maxDay ? Number(maxDay.slice(5, 7)) - 1 : 11;
  const [year, setYear] = useState(Math.min(shown.getFullYear(), maxYear));
  const [pickingYear, setPickingYear] = useState(false);
  const [pageStart, setPageStart] = useState(() => yearPageStart(Math.min(shown.getFullYear(), maxYear)));
  const grid = useRef<HTMLDivElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  // Push the year sub-view above Popover / PhoneSheet on the LIFO Escape & Android-back stack.
  useEscapeToClose(() => setPickingYear(false), pickingYear);
  useWheelStep(panel, (n) => {
    if (pickingYear) {
      setPageStart((p) => Math.max(MIN_YEAR, Math.min(yearPageStart(maxYear), p + n * YEAR_PAGE_SIZE)));
      return;
    }
    const next = addMonths(focus, n);
    if (maxDay && next.slice(0, 7) > maxDay.slice(0, 7)) return;
    const nextYear = dayAtNoon(next).getFullYear();
    setYear(nextYear);
    setPageStart(yearPageStart(nextYear));
    onMove(next);
  }, canWheel, wheelStep);
  useEffect(() => {
    const box = grid.current;
    (box?.querySelector<HTMLButtonElement>('[aria-current="true"]') ?? box?.querySelector<HTMLButtonElement>('button'))?.focus();
  }, [pickingYear]);
  const name = new Intl.DateTimeFormat(locale, { month: 'short' }); // date-ok: a month name carries no day, so no date-order setting applies
  const long = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }); // date-ok: the same, for the screen reader
  const tileSize = fill ? 'h-full min-h-9 [@media(hover:none)]:min-h-11 rounded-lg' : 'h-9 [@media(hover:none)]:h-11 rounded-md';
  return (
    <div
      ref={panel}
      className={fill ? 'flex flex-1 min-h-0 flex-col' : undefined}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        // Only the picker (or year sub-view) closes, not the host menu or window.
        e.preventDefault();
        e.stopPropagation();
        if (pickingYear) {
          setPickingYear(false);
        } else {
          onClose();
        }
      }}
    >
      <div className={`flex shrink-0 items-center justify-between${fill ? ' border-b border-divider pb-1.5' : ''}`}>
        <IconButton
          label={pickingYear ? t('monthGrid.previousYears') : t('stats:wellness.pixels.prevYear')}
          onClick={() => {
            if (pickingYear) {
              setPageStart((p) => Math.max(MIN_YEAR, p - YEAR_PAGE_SIZE));
            } else {
              setYear((y) => Math.max(MIN_YEAR, y - 1));
            }
          }}
        >
          <CaretLeft aria-hidden="true" />
        </IconButton>
        <button
          type="button"
          aria-live="polite"
          aria-expanded={pickingYear}
          aria-label={pickingYear ? t('monthGrid.backToMonths') : t('monthGrid.pickYear')}
          onClick={() => {
            setPickingYear((v) => {
              const next = !v;
              if (next) setPageStart(yearPageStart(year));
              return next;
            });
          }}
          className={`inline-flex items-center gap-1 rounded-md px-2.5 h-8 ${TOUCH_ROW} text-compact font-semibold tabular-nums transition outline-none focus-visible:ring-2 focus-visible:ring-accent ${
            pickingYear
              ? `bg-accent/12 text-accent-strong ${TOUCH_ACTIVE_PILL}`
              : 'text-pn hover:bg-pn/5'
          }`}
        >
          <span>{pickingYear ? `${pageStart} - ${pageStart + YEAR_PAGE_SIZE - 1}` : year}</span>
          <CaretDown aria-hidden="true" className={`shrink-0 text-accent transition-transform ${pickingYear ? 'rotate-180' : ''}`} />
        </button>
        <IconButton
          label={pickingYear ? t('monthGrid.nextYears') : t('stats:wellness.pixels.nextYear')}
          disabled={pickingYear ? pageStart + YEAR_PAGE_SIZE > maxYear : year >= maxYear}
          onClick={() => {
            if (pickingYear) {
              setPageStart((p) => Math.min(yearPageStart(maxYear), p + YEAR_PAGE_SIZE));
            } else {
              setYear((y) => Math.min(maxYear, y + 1));
            }
          }}
        >
          <CaretRight aria-hidden="true" />
        </IconButton>
      </div>
      <div ref={grid} className={fill ? 'mt-2.5 flex-1 min-h-0 grid grid-cols-3 grid-rows-4 gap-2' : 'mt-1.5 grid grid-cols-3 gap-1.5'}>
        {pickingYear
          ? Array.from({ length: YEAR_PAGE_SIZE }, (_, i) => {
              const y = pageStart + i;
              const isShown = y === year;
              const isNow = y === now.getFullYear();
              const disabled = y > maxYear;
              return (
                <button
                  key={y}
                  type="button"
                  data-year={y}
                  disabled={disabled}
                  aria-current={isShown ? 'true' : undefined}
                  aria-label={String(y)}
                  onClick={() => {
                    setYear(y);
                    setPickingYear(false);
                  }}
                  className={`${tileSize} border text-compact tabular-nums transition outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-35 disabled:cursor-not-allowed ${tileTone(isShown, isNow)}`}
                >
                  {y}
                </button>
              );
            })
          : Array.from({ length: 12 }, (_, m) => {
              const date = new Date(year, m, 1, 12);
              const isShown = year === shown.getFullYear() && m === shown.getMonth();
              const isNow = year === now.getFullYear() && m === now.getMonth();
              const disabled = year > maxYear || (year === maxYear && m > maxMonth);
              return (
                <button
                  key={m}
                  type="button"
                  data-month={m}
                  disabled={disabled}
                  aria-current={isShown ? 'true' : undefined}
                  aria-label={long.format(date)}
                  onClick={() => {
                    const target = addMonths(focus, (year - shown.getFullYear()) * 12 + m - shown.getMonth());
                    onPick(maxDay && target > maxDay ? maxDay : target);
                  }}
                  className={`${tileSize} border text-compact transition outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-35 disabled:cursor-not-allowed ${tileTone(isShown, isNow)}`}
                >
                  {name.format(date)}
                </button>
              );
            })}
      </div>
    </div>
  );
}
