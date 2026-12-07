import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { MAC_DRAG_PROPS } from './macTitlebar';
import { useTranslation } from 'react-i18next';
import { CalendarDot, CalendarDots, CalendarMinus, CaretDown, CaretLeft, CaretRight, Plus } from './icons';
import { HoverLabel, IconButton, NinjaIcon, Popover } from './ui';
import { WEEK_START_DAY, formatInstant, toLocalIso, useDateFormatKey, weekStartSetting, weekdayDate, weekdayLabel, type WeekStart } from './intlFormat';
import { addDays, addMonths, dayAtNoon, localeFirstWeekday, monthCells, weekCells } from './localDate';
import { intlLocale } from './languages';
import { useSpaces } from './SpacesContext';
import type { SpaceId } from './spaces';
import type { LocalNote } from './db';
import type { DayKind } from './notesViewUtils';
import { typeGlyph } from './NoteRow';
import { moodColor } from './moodColors';
import { moodAnchor } from './moodMark';
import { TOUCH_ACTIVE_PILL, TOUCH_ROW } from './touchTarget';
import { useEscapeToClose } from './useEscapeToClose';

/**
 * One month of days. It draws and reports a click, nothing else: the hosts
 * own the data and decide what a picked day does. It replaces the browser
 * date field, whose calendar is a separate window the page cannot place,
 * mark or connect to an entry.
 * Spec: docs/internal/specs/journal-calendar.md
 */

export { addDays, addMonths, dayAtNoon, monthCells, weekCells };

/** The first day of the week, 0 = Sunday: the synced setting, or on Automatic
 *  the locale's own. Monday where the engine cannot say. */
export function firstWeekday(locale: string, setting: WeekStart = weekStartSetting()): number {
  if (setting !== 'auto') return WEEK_START_DAY[setting];
  return localeFirstWeekday(locale);
}

/** `firstWeekday` for the app language, read again when the setting changes. */
export function useWeekStart(): number {
  useDateFormatKey();
  return firstWeekday(intlLocale());
}

function sameMonth(a: string, b: string): boolean {
  return a.slice(0, 7) === b.slice(0, 7);
}

/** The most dots a day draws; the list under the grid names the rest. */
const MAX_DOTS = 3;

/** A day's dot. `color` paints it in a tone of its own and `bar` makes it a
 *  short bar: the tracker in focus in Journals, and the trackers the
 *  Calendar's phone strip shows. Spec: docs/internal/specs/tracker-focus-771.md */
type Dot = { space: SpaceId | null; kind?: LocalNote['type'] | DayKind; color?: string; bar?: boolean };

/** The color of an item type in a calendar: the app's type color, except a
 *  birthday, which is pink so it never reads as a note in the accent.
 *  theme-ok: a fixed hue like the journal purple, the same in every theme. */
export function dayKindColor(kind: LocalNote['type'] | DayKind): string {
  return kind === 'contact' ? 'text-pink-500 dark:text-pink-400' : typeGlyph(kind).color;
}

/** The dots of a day, in its type's color and its space's shape: each type
 *  and space once first, so a mixed day shows its mix, then repeats, so
 *  three notes still read as three. A day in both spaces always shows one
 *  dot of the other space. */
export function pickDots(found: readonly Dot[]): Dot[] {
  const seen = new Set<string>();
  const first: Dot[] = [];
  const rest: Dot[] = [];
  for (const dot of found) {
    const key = `${dot.kind ?? ''}|${dot.space ?? ''}|${dot.color ?? ''}`;
    (seen.has(key) ? rest : first).push(dot);
    seen.add(key);
  }
  const picked = first.slice(0, MAX_DOTS);
  const other = first.find((d) => d.space !== first[0]!.space);
  if (other && !picked.includes(other)) picked[MAX_DOTS - 1] = other;
  return [...picked, ...rest].slice(0, MAX_DOTS);
}

type Props = {
  /** The days that get a dot. With `entriesOf`, a dot per space: Personal
   *  round, non-Personal spaces square, so the shape tells them apart without
   *  color. Spec: docs/internal/specs/spaces.md (section 9) */
  marked: { has(day: string): boolean; entriesOf?(day: string): readonly Dot[] };
  /** The day drawn with a ring. */
  selected?: string;
  /** Optional start..end span highlighted softly on the small grid (e.g. Start -> Due date). */
  range?: { start: string; end: string };
  /** A day in the month to show first. Today when absent. */
  initialMonth?: string;
  onPick: (day: string) => void;
  /** One week or the whole month (six weeks). The arrows step by the same unit. */
  weeks?: 1 | 6;
  /** When set, a button beside the arrows switches between week and month. */
  onToggleWeeks?: () => void;
  /** When set, a Today row heads the grid and calls this. */
  onToday?: () => void;
  /** Called when the small header's Show today button jumps back to today (#997). */
  onShowToday?: () => void;
  /** `large` fills its host: each day is a grid cell with its number as a
   *  button and the host's content under it (`renderDay`), each week row
   *  takes an overlay (`renderWeek`, the multi-day bars). `small` is the
   *  240 px grid of dots every popover and card draws. */
  size?: 'small' | 'large';
  /** A `small` grid as wide as its host: the band at the top of a list (the
   *  full width of the list since 2026-10-22) and the Home card (#798). */
  wide?: boolean;
  /** Stretch the 6 week rows to fill a fixed-height Home card instead of
   *  leaving empty vertical bands above and below the month. */
  fill?: boolean;
  /** The focused day, when the host keeps it (the Calendar pillar keeps the
   *  month across an open item and Back). The grid keeps its own otherwise. */
  focus?: string;
  onFocusChange?: (day: string) => void;
  /** Large: what a day cell holds under its number. */
  renderDay?: (day: string, state: { inMonth: boolean; isToday: boolean }) => ReactNode;
  /** Large: an overlay over one week row, for items that run across days. */
  renderWeek?: (days: readonly string[]) => ReactNode;
  /** Large month: what sits beside a day's number (the trackers the Calendar
   *  shows), within the number row's height.
   *  Spec: docs/internal/specs/tracker-focus-771.md (section 6) */
  renderDayBadge?: (day: string) => ReactNode;
  /** Large: a click on a cell's empty space or its plus, to create on that day. */
  onAdd?: (day: string) => void;
  /** Large: an optional Ninja quick-add icon beside the cell's plus button. */
  onQuickAdd?: (day: string) => void;
  /** Large: a right-click on a cell's empty space (an item's own menu comes first). */
  onDayMenu?: (e: React.MouseEvent, day: string) => void;
  /** Large: controls at the end of the header row (the view switch). */
  headerEnd?: ReactNode;
  /** Large: the header's second row (the legend). */
  headerBelow?: ReactNode;
  /** Large: before the title (the drawer button). */
  headerStart?: ReactNode;
  /** A narrow first column with the ISO week number (the synced setting). */
  weekNumbers?: boolean;
  /** Large: a list item dragged over a day, and dropped on it. */
  drop?: { accepts: (e: React.DragEvent) => boolean; onDrop: (day: string, e: React.DragEvent) => void };
  /** Small: the mood look of the Journals calendar. A day with a mood is a
   *  disc in its color, a day written without one a ring, a day with only
   *  health or check-in data a quiet muted dot; the dots give way to mood/ring.
   *  Spec: docs/internal/issues/0439.md (Spec) */
  moodOf?: (day: string) => number | 'written' | 'tracked' | undefined;
  /** Large: the day counter (#815). */
  counter?: DayCounter;
  /** Whether vertical wheel events step the month or week (#810). Inline
   *  mini-calendars inside scrolling lists pass `false` so column scrolling
   *  never changes the month (#899). */
  wheelStep?: boolean;
};

/** The day counter on the large month (#815). While `active`, a click on a
 *  day, or at any time a shift-click, goes to `pick` and not to the cell's
 *  own action; the days from `lo` to `hi` take the range look, and `badge`
 *  marks the day that moves with its count. The days that count are filled:
 *  `hi` is only outlined unless `hiCounted`, so the filled days always match
 *  the number. `hover` follows the pointer, so the count can show where a
 *  click would land.
 *  Spec: docs/internal/specs/calendar-pillar-spec.md (section 15) */
export type DayCounter = {
  active: boolean;
  lo: string | null;
  hi: string | null;
  hiCounted: boolean;
  badge: { day: string; text: string } | null;
  pick: (day: string) => void;
  hover: (day: string | null) => void;
};

/** The number beside a row of the month: the ISO week of the row's Thursday.
 *  A row that starts on Sunday or Saturday holds one or two days of the week
 *  before, and its first cell would number the row by them, not by the five
 *  or six days that share the week (every row in a Sunday-first year was one
 *  off). Thursday is in the ISO week of the row's majority for every start. */
export function rowWeek(days: readonly string[], weekStart: number): number {
  return isoWeek(days[(4 - weekStart + 7) % 7]!);
}

/** The ISO 8601 week number of a day. */
function isoWeek(day: string): number {
  const d = dayAtNoon(day);
  const thursday = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 3 - ((d.getDay() + 6) % 7), 12);
  const jan4 = new Date(thursday.getFullYear(), 0, 4, 12);
  return 1 + Math.round(((thursday.getTime() - jan4.getTime()) / 86_400_000 - 3 + ((jan4.getDay() + 6) % 7)) / 7);
}

// One wheel turn is one step. A trackpad flick sends a long run of small
// deltas; the run must add up to a step, and after a step the rest of the run
// is ignored until a short pause. A mouse wheel turned on and on repeats after
// WHEEL_REPEAT_MS; a flick's momentum, whose deltas fade under half of the
// run's largest delta, does not.
// Spec: docs/internal/specs/calendar-pillar-spec.md (step 3, #810)
const WHEEL_STEP_PX = 40;
const WHEEL_PAUSE_MS = 120;
const WHEEL_REPEAT_MS = 450;

/**
 * The wheel over a calendar steps it (#810): down or away is the next month,
 * week or day, up is the previous one. `canStep` lets a host keep the wheel
 * for its own scroll (a large month taller than its pane, or an overflowing
 * popover). Passing `enabled = false` omits the non-passive listener so an
 * inline mini-calendar never blocks or hijacks column scrolling (#899). Pinch
 * zoom (ctrlKey) and a horizontal swipe pass through.
 */
function useWheelStep(ref: React.RefObject<HTMLElement | null>, onStep: (n: 1 | -1) => void, canStep?: (el: HTMLElement) => boolean, enabled = true) {
  const latest = useRef({ onStep, canStep });
  latest.current = { onStep, canStep };
  useEffect(() => {
    if (!enabled) return;
    const el = ref.current;
    if (!el) return;
    let sum = 0;
    let last = -Infinity;
    let stepped = -Infinity;
    let stepDelta = 0;
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      // A part inside the header that is no place to change the month (the
      // day counter's strip, #815) is marked and left alone.
      if (e.target instanceof Element && e.target.closest('[data-no-wheel-step]')) return;
      if (latest.current.canStep && !latest.current.canStep(el)) return;
      e.preventDefault();
      const now = e.timeStamp;
      const delta = e.deltaMode === 0 ? e.deltaY : e.deltaY * 16;
      if (now - last > WHEEL_PAUSE_MS) { sum = 0; stepped = -Infinity; stepDelta = 0; }
      last = now;
      stepDelta = Math.max(stepDelta, Math.abs(delta));
      if (now - stepped < WHEEL_REPEAT_MS || (stepped > -Infinity && Math.abs(delta) < stepDelta / 2)) return;
      sum += delta;
      if (Math.abs(sum) < WHEEL_STEP_PX) return;
      latest.current.onStep(sum > 0 ? 1 : -1);
      sum = 0;
      stepped = now;
    };
    // Not passive: the page under the calendar must not scroll as well.
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [ref, enabled]);
}

/** A calendar steps on the wheel only when neither it nor a scrollable
 *  container around it (up to a fixed popover boundary) needs to scroll. */
function fitsWithoutScroll(el: HTMLElement, selfScrolls = false): boolean {
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    const cs = getComputedStyle(node);
    const scrollable = (selfScrolls && node === el) || cs.overflowY === 'auto' || cs.overflowY === 'scroll';
    if (scrollable && node.scrollHeight > node.clientHeight + 1) return false;
    if (cs.position === 'fixed') break;
  }
  return true;
}

const fitsLargeMonth = (el: HTMLElement) => fitsWithoutScroll(el, true);
const fitsSmallGrid = (el: HTMLElement) => fitsWithoutScroll(el, false);

const YEAR_PAGE_SIZE = 12;
const MIN_YEAR = 1000;
const MAX_YEAR = 9999;
/** First year of the 12-year page holding `y`, anchored on 2020 (2020-2031). */
function yearPageStart(y: number): number {
  const offset = (((y - 2020) % YEAR_PAGE_SIZE) + YEAR_PAGE_SIZE) % YEAR_PAGE_SIZE;
  return Math.max(MIN_YEAR, Math.min(MAX_YEAR - YEAR_PAGE_SIZE + 1, y - offset));
}

/**
 * The month and year picker the title caret opens (#750): a year toggle with
 * its arrows, then the twelve months (or twelve years in-place when the year
 * pill is tapped, so jumping decades never shifts the popover or sheet). A
 * pick keeps the day of the month (clamped to the month's length), so a week
 * or day view stays where it was in the month. The month/year shown is filled,
 * the current month/year has a ring.
 * Spec: docs/internal/specs/calendar-pillar-spec.md (step 3), docs/internal/design/patterns/181-190.md (182)
 */
function MonthYearPanel({ focus, onPick, onMove, onClose, wheelStep = true, fill = false }: { focus: string; onPick: (day: string) => void; onMove: (day: string) => void; onClose: () => void; wheelStep?: boolean; fill?: boolean }) {
  const { t } = useTranslation('shell');
  const locale = intlLocale();
  const shown = dayAtNoon(focus);
  const now = new Date();
  const [year, setYear] = useState(shown.getFullYear());
  const [pickingYear, setPickingYear] = useState(false);
  const [pageStart, setPageStart] = useState(() => yearPageStart(shown.getFullYear()));
  const grid = useRef<HTMLDivElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  // Push the year sub-view above Popover / PhoneSheet on the LIFO Escape & Android-back stack.
  useEscapeToClose(() => setPickingYear(false), pickingYear);
  // The wheel moves the month here too, as on the days (#810): the filled
  // month walks, the year follows it, and the picker stays open. In year mode
  // it steps 12-year pages instead.
  useWheelStep(panel, (n) => {
    if (pickingYear) {
      setPageStart((p) => Math.max(MIN_YEAR, Math.min(MAX_YEAR - YEAR_PAGE_SIZE + 1, p + n * YEAR_PAGE_SIZE)));
      return;
    }
    const next = addMonths(focus, n);
    const nextYear = dayAtNoon(next).getFullYear();
    setYear(nextYear);
    setPageStart(yearPageStart(nextYear));
    onMove(next);
  }, fitsSmallGrid, wheelStep);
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
          onClick={() => {
            if (pickingYear) {
              setPageStart((p) => Math.min(MAX_YEAR - YEAR_PAGE_SIZE + 1, p + YEAR_PAGE_SIZE));
            } else {
              setYear((y) => Math.min(MAX_YEAR, y + 1));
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
              const tone = isShown
                ? 'border-accent bg-accent/12 text-accent-strong font-semibold'
                : isNow
                  ? 'border-accent/45 bg-surface-2 text-accent font-medium hover:border-accent hover:bg-accent/5'
                  : 'border-divider bg-track/40 text-pn hover:border-accent/45 hover:bg-accent/5';
              return (
                <button
                  key={y}
                  type="button"
                  data-year={y}
                  aria-current={isShown ? 'true' : undefined}
                  aria-label={String(y)}
                  onClick={() => {
                    setYear(y);
                    setPickingYear(false);
                  }}
                  className={`${tileSize} border text-compact tabular-nums transition outline-none focus-visible:ring-2 focus-visible:ring-accent ${tone}`}
                >
                  {y}
                </button>
              );
            })
          : Array.from({ length: 12 }, (_, m) => {
              const date = new Date(year, m, 1, 12);
              const isShown = year === shown.getFullYear() && m === shown.getMonth();
              const isNow = year === now.getFullYear() && m === now.getMonth();
              // Calm tinted-border grammar from the UI catalog (choiceTileClass soft / PRIMARY_BTN_SKIN).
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
                  aria-label={long.format(date)}
                  onClick={() => onPick(addMonths(focus, (year - shown.getFullYear()) * 12 + m - shown.getMonth()))}
                  className={`${tileSize} border text-compact transition outline-none focus-visible:ring-2 focus-visible:ring-accent ${tone}`}
                >
                  {name.format(date)}
                </button>
              );
            })}
      </div>
    </div>
  );
}

export function MonthGrid({
  marked, selected, range, initialMonth, onPick, weeks = 6, onToggleWeeks, onToday, onShowToday,
  size = 'small', wide = true, fill = false, focus: heldFocus, onFocusChange, renderDay, renderWeek, renderDayBadge, onAdd, onQuickAdd, onDayMenu, headerEnd, headerBelow, headerStart, weekNumbers = false, drop, moodOf, counter, wheelStep = true,
}: Props) {
  const { t } = useTranslation('shell');
  const { spaceName } = useSpaces();
  const today = toLocalIso(new Date());
  const [ownFocus, setOwnFocus] = useState(initialMonth ?? selected ?? today);
  const focus = heldFocus ?? ownFocus;
  const setFocus = (day: string) => {
    setOwnFocus(day);
    onFocusChange?.(day);
  };
  const moved = useRef(false);
  const [picking, setPicking] = useState(false);
  const titleRef = useRef<HTMLButtonElement | null>(null);
  const closePicker = () => {
    setPicking(false);
    titleRef.current?.focus();
  };
  const [dropDay, setDropDay] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const locale = intlLocale();
  const weekStart = useWeekStart();
  const cells = weeks === 1 ? weekCells(focus, weekStart) : monthCells(focus, weekStart);
  const showToday = weeks === 1 ? !cells.includes(today) : !sameMonth(focus, today);
  const step = (n: number) => (weeks === 1 ? addDays(focus, 7 * n) : addMonths(focus, n));
  useWheelStep(gridRef, (n) => setFocus(step(n)), size === 'large' ? fitsLargeMonth : fitsSmallGrid, wheelStep);
  const title = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(dayAtNoon(focus)); // date-ok: a month heading carries no day, so no date-order setting applies
  const shortTitle = new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric' }).format(dayAtNoon(focus)); // date-ok: the same heading, short
  // A narrow host (a tight list pane, a grid tile) shows the short month, so
  // the heading never wraps beside the arrows; a screen reader always hears
  // the long one. The breakpoint always budgets for the Show today slot too,
  // so stepping off today never toggles the heading or hides another button
  // and shifts the icons under the pointer (#891).
  const extra = (headerEnd ? 1 : 0) + (onToggleWeeks ? 1 : 0) + 1;
  const shortUpTo = ['@min-[240px]/month:hidden', '@min-[272px]/month:hidden', '@min-[304px]/month:hidden'][extra - 1];
  const longFrom = ['@min-[240px]/month:inline', '@min-[272px]/month:inline', '@min-[304px]/month:inline'][extra - 1];
  // Touch-size buttons (40px each) leave the long name room only from 320px, 40px more per extra button.
  const touchShort = ['[@media(hover:none)]:@max-[319.98px]/month:inline', '[@media(hover:none)]:@max-[359.98px]/month:inline', '[@media(hover:none)]:@max-[399.98px]/month:inline'][extra - 1];
  const touchLong = ['[@media(hover:none)]:@max-[319.98px]/month:hidden', '[@media(hover:none)]:@max-[359.98px]/month:hidden', '[@media(hover:none)]:@max-[399.98px]/month:hidden'][extra - 1];
  // Tighten mouse buttons (32px -> 28px) and title padding below the full-size
  // width for this host's button count, so all five controls (including Show
  // today and Open the calendar) fit side by side at the default 288px list
  // pane (256px inner width) without hiding or shifting any button.
  const tightTitle = [
    '@max-[207.98px]/month:px-1',
    '@max-[207.98px]/month:px-1 [@media(hover:hover)]:@max-[247.98px]/month:px-1',
    '@max-[207.98px]/month:px-1 [@media(hover:hover)]:@max-[287.98px]/month:px-1',
  ][extra - 1];
  const tightBtns = [
    '[@media(hover:hover)]:@max-[207.98px]/month:[&_.w-8]:w-7',
    '[@media(hover:hover)]:@max-[247.98px]/month:[&_.w-8]:w-7',
    '[@media(hover:hover)]:@max-[287.98px]/month:[&_.w-8]:w-7',
  ][extra - 1];
  const heading = (
    <span aria-live="polite" className="min-w-0 truncate">
      <span aria-hidden="true" className={`${shortUpTo} ${touchShort}`}>{shortTitle}</span>
      <span aria-hidden="true" className={`hidden ${longFrom} ${touchLong}`}>{title}</span>
      <span className="sr-only">{title}</span>
    </span>
  );

  // Focus follows the arrow keys only, so opening the grid never steals focus.
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${focus}"]`)?.focus();
  }, [focus]);

  function onKeyDown(e: React.KeyboardEvent) {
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
    // The menus around the grid move focus with these keys too; the grid keeps them.
    e.preventDefault();
    e.stopPropagation();
    moved.current = true;
    setFocus(next());
  }

  const navBtn = 'inline-flex items-center justify-center w-8 h-8 [@media(hover:none)]:w-10 [@media(hover:none)]:h-10 rounded-md text-accent hover:bg-pn/5 transition';
  if (size === 'large') {
    return (
      <LargeMonth
        focus={focus}
        today={today}
        title={title}
        shortTitle={shortTitle}
        cells={cells}
        weekStart={weekStart}
        weeks={weeks}
        gridRef={gridRef}
        onKeyDown={onKeyDown}
        onPrev={() => setFocus(step(-1))}
        onNext={() => setFocus(step(1))}
        onJump={setFocus}
        onToday={onToday}
        onPick={onPick}
        renderDay={renderDay}
        renderWeek={renderWeek}
        renderDayBadge={renderDayBadge}
        onAdd={onAdd}
        onQuickAdd={onQuickAdd}
        onDayMenu={onDayMenu}
        headerEnd={headerEnd}
        headerBelow={headerBelow}
        headerStart={headerStart}
        weekNumbers={weekNumbers}
        drop={drop}
        counter={counter}
      />
    );
  }
  // Every calendar in the app draws through here: the hosts give a container
  // and nothing else, so the width, the title, the Today row and the day
  // states stay one design in the list, the popovers and the entry menu.
  // Under 208 px (the short title's width) the title and the header buttons
  // tighten, so the arrows and a host's button still fit beside the title.
  // min-w-0: with touch-size arrows the long month name can be wider than
  // the room left; it truncates instead of pushing the arrows out.
  const shortDays = Array.from({ length: 7 }, (_, i) => weekdayLabel(weekdayDate((weekStart + i) % 7), 'short'));
  const shortFits = shortDays.every((name) => [...name].length <= 6);
  const titleClass = `inline-flex min-w-0 max-w-full items-center gap-1 rounded-md px-2 ${tightTitle} py-1 text-compact font-medium text-pn`;
  const fillBox = fill && weeks === 6;
  const fillMonth = fillBox && !picking;
  return (
    <div
      data-fill-box={fillBox ? '' : undefined}
      className={`@container/month w-full ${wide ? '' : 'max-w-[240px]'} ${fillBox ? 'flex flex-1 min-h-0 flex-col' : ''} mx-auto select-none`}
    >
      {onToday && (
        <button
          type="button"
          onClick={onToday}
          className="mb-2 w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-start ring-[1.5px] ring-inset ring-accent hover:bg-accent/10 transition"
        >
          <span className="inline-flex items-center gap-1.5 text-body font-medium text-pn">
            <CalendarDot aria-hidden="true" className="text-accent shrink-0" />
            {t('backfillPopover.today')}
          </span>
          <span className="text-small tabular-nums font-semibold text-accent">{formatInstant(dayAtNoon(today), 'dayMonth')}</span>
        </button>
      )}
      {/* The month arrows sit together at the end, so they never read as the
          back arrow a menu puts at the start of the same row. */}
      <div className="flex items-center justify-between min-w-0 mb-1">
        {/* The title opens the month and year picker (#750); the week and
            month switch is its own button beside the arrows. */}
        <HoverLabel label={t('monthGrid.pickMonthTip')} position="below-start" disabled={picking} className="flex min-w-0">
          <button
            ref={titleRef}
            type="button"
            onClick={() => setPicking((p) => !p)}
            aria-expanded={picking}
            aria-label={t('monthGrid.pickMonth', { month: title })}
            className={`${titleClass} hover:bg-pn/5 transition`}
          >
            {heading}
            <CaretDown aria-hidden="true" className={`shrink-0 text-accent transition-transform ${picking ? 'rotate-180' : ''}`} />
          </button>
        </HoverLabel>
        <div className={`flex shrink-0 items-center ${tightBtns} ${picking ? 'invisible' : ''}`}>
          {/* Each optional control owns a real flex-item slot (never
              display:contents, which macOS WKWebView fails to resize cleanly on
              dynamic unmount inside flex containers, #947). The Show today slot
              stays mounted at its button width even on today, so stepping away
              or back never adds/removes a flex child, changes the group width,
              or shifts any icon under the pointer (#891, #947). Host control
              hides first, then the week switch, then Show today. */}
          <div
            data-cal-slot="today"
            className={`shrink-0 flex items-center justify-center w-8 h-8 [@media(hover:none)]:w-10 [@media(hover:none)]:h-10 [@media(hover:none)]:@max-[419.98px]/month:w-8 @max-[191.98px]/month:hidden [@media(hover:none)]:@max-[219.98px]/month:hidden ${!showToday ? '@max-[419.98px]/month:hidden' : ''}`}
          >
            {showToday && (
              <HoverLabel label={t('monthGrid.showToday')} position="below" disabled={picking}>
                <button
                  type="button"
                  onClick={(e) => {
                    // Keyboard activation keeps focus inside the grid after this button unmounts.
                    if (e.detail === 0) moved.current = true;
                    setFocus(today);
                    onShowToday?.();
                  }}
                  aria-label={t('monthGrid.showToday')}
                  className={navBtn}
                >
                  <CalendarDot aria-hidden="true" />
                </button>
              </HoverLabel>
            )}
          </div>
          {onToggleWeeks && (
            <div data-cal-slot="weeks" className="shrink-0 flex items-center @max-[219.98px]/month:hidden [@media(hover:none)]:@max-[259.98px]/month:hidden">
              <HoverLabel label={t(weeks === 6 ? 'monthGrid.showOneWeek' : 'monthGrid.showWholeMonth')} position="below" disabled={picking}>
                <button type="button" onClick={onToggleWeeks} aria-expanded={weeks === 6} aria-label={t(weeks === 6 ? 'monthGrid.showOneWeek' : 'monthGrid.showWholeMonth')} className={`${navBtn} [@media(hover:none)]:@max-[419.98px]/month:!w-8`}>
                  {weeks === 6 ? <CalendarMinus aria-hidden="true" /> : <CalendarDots aria-hidden="true" />}
                </button>
              </HoverLabel>
            </div>
          )}
          <HoverLabel label={t(weeks === 1 ? 'monthGrid.previousWeek' : 'monthGrid.previousMonth')} position="below" disabled={picking}>
            <button type="button" onClick={() => setFocus(step(-1))} aria-label={t(weeks === 1 ? 'monthGrid.previousWeek' : 'monthGrid.previousMonth')} className={`${navBtn} [@media(hover:none)]:@max-[419.98px]/month:!w-8`}>
              <CaretLeft aria-hidden="true" />
            </button>
          </HoverLabel>
          <HoverLabel label={t(weeks === 1 ? 'monthGrid.nextWeek' : 'monthGrid.nextMonth')} position={headerEnd ? 'below' : 'below-end'} disabled={picking}>
            <button type="button" onClick={() => setFocus(step(1))} aria-label={t(weeks === 1 ? 'monthGrid.nextWeek' : 'monthGrid.nextMonth')} className={`${navBtn} [@media(hover:none)]:@max-[419.98px]/month:!w-8`}>
              <CaretRight aria-hidden="true" />
            </button>
          </HoverLabel>
          {headerEnd && (
            <div data-cal-slot="end" className={`shrink-0 flex items-center ${onToggleWeeks ? '@max-[247.98px]/month:hidden [@media(hover:none)]:@max-[299.98px]/month:hidden' : '@max-[219.98px]/month:hidden [@media(hover:none)]:@max-[259.98px]/month:hidden'}`}>
              {headerEnd}
            </div>
          )}
        </div>
      </div>
      {picking && <MonthYearPanel focus={focus} onPick={(day) => { setFocus(day); closePicker(); }} onMove={setFocus} onClose={closePicker} wheelStep={wheelStep} fill={fillBox} />}
      <div
        ref={gridRef}
        role="group"
        aria-label={title}
        onKeyDown={onKeyDown}
        className={`${picking ? 'hidden' : 'grid'} ${weekNumbers ? 'grid-cols-[1.5rem_repeat(7,minmax(0,1fr))]' : 'grid-cols-7'} ${fillMonth ? 'flex-1 min-h-0 grid-rows-[auto_repeat(6,minmax(2.5rem,1fr))] [@media(hover:none)]:grid-rows-[auto_repeat(6,minmax(2.75rem,1fr))]' : ''} gap-0.5 text-center`}
      >
        {weekNumbers && <div aria-hidden="true" />}
        {/* A grid with room (a phone-wide strip, a list band) names the
            weekdays as the large month does; a narrow one keeps one letter.
            A locale whose short names are whole words (pt-PT "domingo")
            keeps the letter too: seven of them do not fit a phone. */}
        {shortDays.map((short, i) => (
          <div key={i} aria-hidden="true" className={`min-w-0 truncate text-meta text-pn-muted ${weeks === 1 ? 'py-0.5 md:py-1' : 'py-1'}`}>
            <span className={shortFits ? '@min-[320px]/month:hidden' : ''}>{weekdayLabel(weekdayDate((weekStart + i) % 7), 'narrow')}</span>
            {shortFits && <span className="hidden @min-[320px]/month:inline">{short}</span>}
          </div>
        ))}
        {cells.map((day, n) => {
          const inMonth = weeks === 1 || sameMonth(day, focus);
          const isToday = day === today;
          const hasEntry = marked.has(day);
          const label = formatInstant(dayAtNoon(day), 'date');
          const found = hasEntry && marked.entriesOf ? marked.entriesOf(day) : [];
          const kinds = found.map((e) => e.space);
          const dots = hasEntry ? (found.length ? pickDots(found) : [{ space: null }]) : [];
          const spaces = new Set(kinds.filter((k): k is SpaceId => k !== null));
          const daySpaceName = spaces.size === 1 ? spaceName([...spaces][0]!) : null;
          const isSelected = day === selected;
          const inRange = Boolean(range && range.start < range.end && day >= range.start && day <= range.end);
          const isRangeEdge = Boolean(inRange && (day === range!.start || day === range!.end));
          const mood = moodOf ? moodOf(day) : undefined;
          const moodDisc = typeof mood === 'number';
          // Selected: a filled square. Today: a ring. A dotted day keeps its
          // dot in both, white on the fill, so no state hides another. In the
          // mood look a disc carries the mood, and selected and today become
          // an outline around it.
          const circle = moodDisc
            ? `font-semibold ${isSelected ? 'outline outline-2 outline-offset-1 outline-accent' : isToday ? 'outline outline-[1.5px] outline-offset-1 outline-accent' : ''} ${inMonth ? '' : 'opacity-60'}`
            : mood === 'written' && !isSelected
              ? `ring-[1.5px] ring-inset ring-current ${dayKindColor('journal')} ${isToday ? 'font-semibold' : ''} ${inMonth ? '' : 'opacity-60'}`
              : isSelected
                ? 'bg-accent-fill text-white font-semibold'
                : isRangeEdge
                  ? 'bg-accent/25 text-accent-strong font-semibold ring-1 ring-inset ring-accent/45'
                  : inRange
                    ? `bg-accent/12 ${isToday ? 'ring-[1.5px] ring-inset ring-accent text-accent font-semibold' : 'text-pn font-medium'}`
                    : isToday
                      ? 'ring-[1.5px] ring-inset ring-accent text-accent font-semibold group-hover:bg-accent/10'
                      : `${inMonth ? 'text-pn' : 'text-pn-muted opacity-60'} group-hover:bg-pn/5`;
          const trackedOnly = mood === 'tracked' && !hasEntry;
          const showDots = (hasEntry && (mood === undefined || mood === 'tracked')) || trackedOnly;
          return (
            <Fragment key={day}>
            {weekNumbers && n % 7 === 0 && (
              <div aria-hidden="true" className="flex items-center justify-center text-meta text-pn-muted tabular-nums">
                {rowWeek(cells.slice(n, n + 7), weekStart)}
              </div>
            )}
            <button
              type="button"
              data-day={day}
              tabIndex={day === focus ? 0 : -1}
              aria-label={
                moodDisc ? t('monthGrid.dayWithMood', { date: label, mood: t(`trackers:mood.anchor.${moodAnchor(mood)}`) })
                  : !hasEntry ? label
                  : kinds.length > 1 ? t('monthGrid.dayWithItems', { date: label, count: kinds.length })
                  : daySpaceName ? t('monthGrid.dayWithEntryIn', { date: label, space: daySpaceName })
                  : t('monthGrid.dayWithEntry', { date: label })
              }
              aria-current={isToday ? 'date' : undefined}
              aria-pressed={selected !== undefined ? isSelected : undefined}
              onClick={() => onPick(day)}
              onDragEnter={drop ? (e) => { if (drop.accepts(e)) { e.preventDefault(); setDropDay(day); } } : undefined}
              onDragOver={drop ? (e) => { if (drop.accepts(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; if (dropDay !== day) setDropDay(day); } } : undefined}
              onDragLeave={drop ? () => setDropDay((d) => (d === day ? null : d)) : undefined}
              onDrop={drop ? (e) => { if (drop.accepts(e)) { e.preventDefault(); setDropDay(null); drop.onDrop(day, e); } } : undefined}
              className={`group min-w-0 flex items-center justify-center ${fillMonth ? 'h-full min-h-10 [@media(hover:none)]:min-h-11' : 'h-10 [@media(hover:none)]:h-11'} outline-none rounded-lg ${dropDay === day ? 'ring-2 ring-inset ring-accent bg-accent/10' : ''}`}
            >
              <span
                className={`relative flex items-center justify-center w-full max-w-10 ${moodOf ? 'aspect-square rounded-full' : fillMonth ? 'h-full max-h-11 pb-2 rounded-lg' : 'h-9 pb-2 rounded-lg'} text-compact tabular-nums transition group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-offset-1 group-focus-visible:outline-accent ${circle}`}
                // A tint of the mood's color, not the color itself: the day's
                // number stays in the text color and the month stays calm.
                style={moodDisc ? { background: `color-mix(in srgb, ${moodColor(mood)} 32%, transparent)` } : undefined}
              >
                {dayAtNoon(day).getDate()}
                {showDots && (
                  // Under 240 px a day cell is too narrow for three dots, so
                  // the first one stays, a size smaller.
                  <span aria-hidden="true" className="absolute bottom-[6px] inset-x-0 flex justify-center gap-[3px] @max-[239.98px]/month:gap-[2px]">
                    {trackedOnly ? (
                      <span className={`w-[5px] h-[5px] @max-[239.98px]/month:w-1 @max-[239.98px]/month:h-1 rounded-full ${isSelected ? 'bg-white' : 'bg-pn-muted/50'}`} />
                    ) : dots.map((dot, i) => (
                      <span
                        key={i}
                        className={`${dot.bar ? 'w-3 h-[3px] rounded-sm' : `w-[5px] h-[5px] @max-[239.98px]/month:w-1 @max-[239.98px]/month:h-1 ${dot.space !== null && dot.space !== 'personal' ? 'rounded-[1px]' : 'rounded-full'}`} ${i >= 1 ? '@max-[239.98px]/month:hidden' : ''} ${isSelected ? 'bg-white' : dot.color ? '' : `bg-current ${dot.kind ? dayKindColor(dot.kind) : 'text-accent'}`}`}
                        style={dot.color && !isSelected ? { backgroundColor: dot.color } : undefined}
                      />
                    ))}
                  </span>
                )}
              </span>
            </button>
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The large month: the same days, keys, week start and RTL mirror as the
 * small grid, with each day a grid cell. The number is the day's focusable
 * button (the roving tab stop), the content under it is the host's chips,
 * the empty space and the plus create. Weekends take a tint, other months
 * fade, today's number is a filled square.
 * Spec: docs/internal/specs/calendar-pillar-spec.md (step 1)
 */
function LargeMonth({
  focus, today, title, cells, weekStart, weeks, gridRef, onKeyDown, onPrev, onNext, onJump, onToday, onPick,
  renderDay, renderWeek, renderDayBadge, onAdd, onQuickAdd, onDayMenu, headerEnd, headerBelow, headerStart, shortTitle, weekNumbers, drop, counter,
}: {
  counter?: DayCounter;
  onDayMenu?: Props['onDayMenu'];
  headerStart?: ReactNode;
  shortTitle?: string;
  headerBelow?: ReactNode;
  focus: string;
  today: string;
  title: string;
  cells: string[];
  weekStart: number;
  weeks: 1 | 6;
  gridRef: React.RefObject<HTMLDivElement | null>;
  onKeyDown: (e: React.KeyboardEvent) => void;
  onPrev: () => void;
  onNext: () => void;
  onJump: (day: string) => void;
  onToday?: () => void;
  onPick: (day: string) => void;
  renderDay?: Props['renderDay'];
  renderWeek?: Props['renderWeek'];
  renderDayBadge?: Props['renderDayBadge'];
  onAdd?: (day: string) => void;
  onQuickAdd?: (day: string) => void;
  headerEnd?: ReactNode;
  weekNumbers: boolean;
  drop?: Props['drop'];
}) {
  const { t } = useTranslation('shell');
  const [dropDay, setDropDay] = useState<string | null>(null);
  const rows = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  const cols = weekNumbers ? 'grid-cols-[2rem_repeat(7,minmax(0,1fr))]' : 'grid-cols-7';
  return (
    <div className="flex flex-col w-full h-full min-h-0 select-none">
      <CalendarHeader
        start={headerStart}
        title={title}
        shortTitle={shortTitle}
        below={headerBelow}
        onPrev={onPrev}
        onNext={onNext}
        prevLabel={t(weeks === 1 ? 'monthGrid.previousWeek' : 'monthGrid.previousMonth')}
        nextLabel={t(weeks === 1 ? 'monthGrid.nextWeek' : 'monthGrid.nextMonth')}
        onToday={onToday}
        end={headerEnd}
        focus={focus}
        onJump={onJump}
      />
      {/* A row never goes below room for the number, two lanes of bars and a
          chip; a short window scrolls the month instead of cutting chips. */}
      <div role="grid" aria-label={title} ref={gridRef} onKeyDown={onKeyDown} onPointerLeave={counter?.active ? () => counter.hover(null) : undefined} className="flex-1 min-h-0 flex flex-col overflow-y-auto overscroll-contain">
        <div role="row" className={`sticky top-0 z-[2] bg-surface-2 shrink-0 grid ${cols} border-b border-divider`}>
          {weekNumbers && <div role="columnheader" aria-hidden="true" />}
          {Array.from({ length: 7 }, (_, i) => (
            <div key={i} role="columnheader" className="text-meta text-pn-muted text-center py-1">
              {weekdayLabel(weekdayDate((weekStart + i) % 7), 'short')}
            </div>
          ))}
        </div>
        {rows.map((days) => (
          <div key={days[0]} role="row" className={`relative flex-1 ${weeks === 1 ? 'min-h-0' : 'min-h-[5.5rem]'} grid ${cols} border-b border-divider last:border-b-0`}>
            {weekNumbers && (
              <div role="rowheader" className="text-meta text-pn-muted text-center pt-1.5 tabular-nums border-e border-divider">
                {rowWeek(days, weekStart)}
              </div>
            )}
            {days.map((day) => {
              const inMonth = weeks === 1 || sameMonth(day, focus);
              const isToday = day === today;
              const weekday = dayAtNoon(day).getDay();
              const weekend = weekday === 0 || weekday === 6;
              const label = formatInstant(dayAtNoon(day), 'date');
              const counting = counter?.active ?? false;
              const countEnd = counting && (day === counter?.lo || day === counter?.hi);
              // The later day, when it does not count: an outline, no fill. One
              // day that is both ends counts 0 days, so it is an outline too.
              const countOpen = countEnd && !counter?.hiCounted && (day !== counter?.lo || counter.lo === counter.hi);
              const inCount = counting && counter?.lo != null && counter.hi != null && day > counter.lo && day < counter.hi;
              const badge = counting && counter?.badge?.day === day ? counter.badge.text : null;
              const restBg = isToday ? 'bg-accent/5' : weekend ? 'bg-pn/[0.03]' : '';
              return (
                <div
                  key={day}
                  role="gridcell"
                  aria-current={isToday ? 'date' : undefined}
                  aria-selected={(countEnd && !countOpen) || inCount ? true : undefined}
                  data-cell={day}
                  // The counter takes the click before a chip, the number or
                  // the add button can: in count mode a day is a day.
                  onClickCapture={counter ? (e) => { if (counter.active || e.shiftKey) { e.preventDefault(); e.stopPropagation(); counter.pick(day); } } : undefined}
                  // A mouse only: a tap sends a made-up hover first, which would
                  // stay behind as the preview on a touch screen.
                  onPointerEnter={counting ? (e) => { if (e.pointerType === 'mouse') counter?.hover(day); } : undefined}
                  onClick={onAdd ? (e) => { if (e.target === e.currentTarget || (e.target instanceof HTMLElement && e.target.hasAttribute('data-cell-body'))) onAdd(day); } : undefined}
                  onContextMenu={onDayMenu ? (e) => { if (!e.defaultPrevented) onDayMenu(e, day); } : undefined}
                  onDragEnter={drop ? (e) => { if (drop.accepts(e)) { e.preventDefault(); setDropDay(day); } } : undefined}
                  onDragOver={drop ? (e) => { if (drop.accepts(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; if (dropDay !== day) setDropDay(day); } } : undefined}
                  onDragLeave={drop ? (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropDay((d) => (d === day ? null : d)); } : undefined}
                  onDrop={drop ? (e) => { if (drop.accepts(e)) { e.preventDefault(); setDropDay(null); drop.onDrop(day, e); } } : undefined}
                  className={`@container/cell group/cell relative hover:z-[3] min-w-0 min-h-0 flex flex-col gap-px p-0.5 sm:p-1 border-e border-divider last:border-e-0 transition-colors ${counting ? 'cursor-pointer' : ''} ${
                    dropDay === day ? 'ring-2 ring-inset ring-accent bg-accent/10'
                      : countOpen ? `ring-2 ring-inset ring-accent ${restBg}`
                      : countEnd ? 'ring-2 ring-inset ring-accent bg-accent/25'
                      : inCount ? 'bg-accent/[0.16]'
                      : restBg
                  }`}
                >
                  <div className="shrink-0 flex items-center justify-between gap-1 pointer-events-none">
                    <button
                      type="button"
                      data-day={day}
                      tabIndex={day === focus ? 0 : -1}
                      aria-label={label}
                      onClick={() => onPick(day)}
                      className={`pointer-events-auto inline-flex items-center justify-center min-w-6 h-6 px-1 rounded-md text-small tabular-nums transition outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
                        isToday ? 'bg-accent-fill text-white font-bold' : `${inMonth ? 'text-pn font-medium' : 'text-pn-muted opacity-60'} hover:bg-pn/5`
                      }`}
                    >
                      {dayAtNoon(day).getDate()}
                    </button>
                    {renderDayBadge && <span className="min-w-0 flex-1 flex">{renderDayBadge(day)}</span>}
                    {badge ? (
                      <span className="px-1 rounded bg-accent-fill text-white text-meta font-semibold tabular-nums">{badge}</span>
                    ) : onAdd && !counting && (
                      <span className="pointer-events-auto hidden group-hover/cell:inline-flex [@media(hover:none)]:hidden items-center gap-0.5 shrink-0">
                        {onQuickAdd && (
                          <HoverLabel label={t('calendar.quickAddNinja')} position="below-end" className="hidden @min-[88px]/cell:inline-flex">
                            <button
                              type="button"
                              tabIndex={-1}
                              onClick={() => onQuickAdd(day)}
                              aria-label={t('calendar.quickAddOn', { date: label })}
                              className="inline-flex items-center justify-center w-5 h-5 p-0 rounded transition hover:scale-110 cursor-pointer"
                            >
                              <NinjaIcon size={20} tone="real" className="block w-full h-full" />
                            </button>
                          </HoverLabel>
                        )}
                        <HoverLabel label={t('calendar.addEvent')} position="below-end" className="inline-flex">
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => onAdd(day)}
                            aria-label={t('calendar.addOn', { date: label })}
                            className="inline-flex items-center justify-center w-5 h-5 rounded border border-dashed border-divider text-pn-muted hover:text-accent hover:border-accent transition"
                          >
                            <Plus aria-hidden="true" />
                          </button>
                        </HoverLabel>
                      </span>
                    )}
                  </div>
                  <div data-cell-body="" className={`min-h-0 flex-1 overflow-hidden flex flex-col gap-px ${inMonth ? '' : 'opacity-55'}`}>
                    {renderDay?.(day, { inMonth, isToday })}
                  </div>
                </div>
              );
            })}
            {renderWeek?.(days)}
          </div>
        ))}
      </div>
    </div>
  );
}

const HEADER_NAV = 'inline-flex items-center justify-center w-7 h-7 [@media(hover:none)]:w-8 [@media(hover:none)]:@min-[430px]/calhead:w-10 [@media(hover:none)]:h-10 rounded-md text-accent hover:bg-pn/5 transition';

/** The header of every large calendar layout, two fixed rows: the title,
 *  the arrows together, Today and the host's controls (the view switch) at
 *  the end; under them the host's second row (the legend), left-aligned. A
 *  narrow pane shows the short title, so row one never wraps. */
export function CalendarHeader({ title, shortTitle, onPrev, onNext, prevLabel, nextLabel, onToday, end, below, start, focus, onJump }: {
  /** With `onJump`: the day shown, for the month and year picker the title opens (#750). */
  focus?: string;
  onJump?: (day: string) => void;
  /** Before the title: the agenda button, and the drawer button where nothing else on screen opens it. */
  start?: ReactNode;
  title: string;
  shortTitle?: string;
  onPrev: () => void;
  onNext: () => void;
  prevLabel: string;
  nextLabel: string;
  onToday?: () => void;
  end?: ReactNode;
  below?: ReactNode;
}) {
  const { t } = useTranslation('shell');
  const [picking, setPicking] = useState(false);
  const titleRef = useRef<HTMLButtonElement | null>(null);
  // The header steps every large layout, also the week and day views, whose
  // hour grid keeps the wheel for its own scroll.
  const headRef = useRef<HTMLDivElement | null>(null);
  useWheelStep(headRef, (n) => (n > 0 ? onNext() : onPrev()));
  const closePicker = () => {
    setPicking(false);
    titleRef.current?.focus();
  };
  const heading = shortTitle ? (
    <>
      <span aria-hidden="true" className="@min-[624px]/calhead:hidden">{shortTitle}</span>
      <span aria-hidden="true" className="hidden @min-[624px]/calhead:inline">{title}</span>
      <span className="sr-only">{title}</span>
    </>
  ) : title;
  return (
    <div ref={headRef} {...MAC_DRAG_PROPS} className="pn-mac-edge-head @container/calhead shrink-0 flex flex-col gap-1 px-2 @min-[430px]/calhead:px-3 py-2 border-b border-divider">
      <div className="flex items-center gap-1 @min-[430px]/calhead:gap-1.5 min-w-0">
        {start}
        {/* Today and the arrows come before the title, so a longer or
            shorter month, week or day name never moves them between two
            clicks (#748). */}
        {onToday && (
          <button
            type="button"
            onClick={onToday}
            aria-label={t('backfillPopover.today')}
            className="shrink-0 h-7 [@media(hover:none)]:h-9 px-2 inline-flex items-center gap-1.5 rounded-md border border-divider text-compact font-medium text-pn hover:border-accent hover:text-accent transition"
          >
            <CalendarDot aria-hidden="true" className="text-accent shrink-0" />
            <span className="hidden @min-[430px]/calhead:inline">{t('backfillPopover.today')}</span>
          </button>
        )}
        <span className="shrink-0 flex items-center">
          <HoverLabel label={prevLabel} position="below">
            <button type="button" onClick={onPrev} aria-label={prevLabel} className={HEADER_NAV}>
              <CaretLeft aria-hidden="true" />
            </button>
          </HoverLabel>
          <HoverLabel label={nextLabel} position="below">
            <button type="button" onClick={onNext} aria-label={nextLabel} className={HEADER_NAV}>
              <CaretRight aria-hidden="true" />
            </button>
          </HoverLabel>
        </span>
        <h2 aria-live="polite" className="min-w-0 flex text-title font-semibold text-pn ms-0.5">
          {focus && onJump ? (
            <HoverLabel label={t('monthGrid.pickMonthTip')} position="below-start" disabled={picking} className="flex min-w-0 text-body font-normal">
              <button
                ref={titleRef}
                type="button"
                onClick={() => setPicking((p) => !p)}
                aria-expanded={picking}
                aria-label={t('monthGrid.pickMonth', { month: title })}
                className="min-w-0 inline-flex items-center gap-1 rounded-md px-1 -mx-1 text-title font-semibold hover:bg-pn/5 transition"
              >
                <span className="min-w-0 truncate">{heading}</span>
                <CaretDown aria-hidden="true" className={`shrink-0 text-accent transition-transform ${picking ? 'rotate-180' : ''}`} />
              </button>
            </HoverLabel>
          ) : <span className="min-w-0 truncate">{heading}</span>}
        </h2>
        {focus && onJump && (
          <Popover open={picking} anchorRef={titleRef} onClose={() => setPicking(false)} className="w-64">
            <MonthYearPanel focus={focus} onPick={(day) => { onJump(day); closePicker(); }} onMove={onJump} onClose={closePicker} />
          </Popover>
        )}
        <span className="flex-1" />
        {end && <span className="shrink-0">{end}</span>}
      </div>
      {below && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">{below}</div>}
    </div>
  );
}
