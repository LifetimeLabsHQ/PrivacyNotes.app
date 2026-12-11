import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { formatInstant, toLocalIso, weekdayDate, weekdayLabel } from './intlFormat';
import { dayAtNoon, type DayCounter } from './MonthGrid';
import { timedBlocks, type TimedBlock } from './calendarLayout';
import type { DayEntry, DayIndex } from './notesViewUtils';
import { minutesOf, shiftDay, timeFromMinutes, weekdayOf } from './schedule';
import { useSwipeStep } from './calendarStep';

/**
 * The hour layout of the Day and Week views. Overlapping cards sit side by
 * side; an overnight item draws in two parts. Layout only: the data, the
 * chips and the cards come from the host.
 */

/** One hour, in pixels. */
const HOUR_PX = 48;
/** A drag snaps to this many minutes. */
const SNAP = 15;
/** A finger that travels further than this made no tap. */
const TAP_SLOP_PX = 10;

type Props = {
  days: readonly string[];
  index: DayIndex;
  hidden: (e: DayEntry) => boolean;
  /** The hour the grid opens scrolled to (Settings › Date & Time › Calendar). */
  firstHour: number;
  /** A kept scroll position, so Back returns to it. */
  scrollRef: { current: number | null };
  renderAllDay: (day: string) => ReactNode;
  /** Under a day's number in its header: the values and strip of the trackers
   *  the Calendar shows. */
  renderDayHead?: (day: string) => ReactNode;
  renderBars: (days: readonly string[]) => ReactNode;
  /** The band's height in lanes of bars, so the chips start under them. */
  renderCard: (block: TimedBlock, day: string) => ReactNode;
  onCreate: (day: string, start: string, end: string) => void;
  onPickDay: (day: string) => void;
  /** A card dropped on an hour: the item's id and the drop's day and time. */
  onDropAt?: (e: React.DragEvent, day: string, time: string) => void;
  accepts?: (e: React.DragEvent) => boolean;
  /** The day counter, on the day headers: the same rules as the month's. */
  counter?: DayCounter;
  /** Highlighted time range kept visible while the event creation dialog is open. */
  pendingDraft?: { day: string; start: string; end: string } | null;
  /** A finger's sideways swipe over the grid: 1 the next week or day, -1 the previous. */
  onStep: (n: 1 | -1) => void;
};

export function CalendarGrid({ days, index, hidden, firstHour, scrollRef, renderAllDay, renderDayHead, renderBars, renderCard, onCreate, onPickDay, onDropAt, accepts, counter, pendingDraft, onStep }: Props) {
  const { t } = useTranslation('shell');
  const scroller = useRef<HTMLDivElement | null>(null);
  const grid = useRef<HTMLDivElement | null>(null);
  useSwipeStep(grid, onStep, () => !counter?.picking);
  const today = toLocalIso(new Date());
  const [now, setNow] = useState(() => new Date());
  const [draft, setDraft] = useState<{ day: string; from: number; to: number } | null>(null);
  const [dropAt, setDropAt] = useState<{ day: string; minutes: number } | null>(null);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    // A little above the first hour, so its label shows whole.
    el.scrollTop = scrollRef.current ?? Math.max(0, firstHour * HOUR_PX - 12);
    // The grid opens at the first shown hour; Back restores where it was.
  }, [firstHour, scrollRef]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Inline, because a class built at runtime never reaches the stylesheet.
  const cols = { gridTemplateColumns: `4rem repeat(${days.length}, minmax(0, 1fr))` };
  const minutesAt = (e: { clientY: number }, col: HTMLElement) => {
    const rect = col.getBoundingClientRect();
    const raw = ((e.clientY - rect.top) / HOUR_PX) * 60;
    return Math.max(0, Math.min(1440 - SNAP, Math.floor(raw / SNAP) * SNAP));
  };

  // The day counter takes a click anywhere in a day's column, as the month's
  // cells do: the header, the all-day row and the hours, cards included. An
  // hour clicked while counting starts no new event.
  const countClick = (day: string) => (counter
    ? (e: React.MouseEvent) => { if (counter.active || e.shiftKey) { e.preventDefault(); e.stopPropagation(); counter.pick(day); } }
    : undefined);
  const countHover = (day: string) => (counter?.active ? (e: React.PointerEvent) => { if (e.pointerType === 'mouse') counter.hover(day); } : undefined);

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>, day: string) {
    if (e.button !== 0 || e.target !== e.currentTarget) return;
    if (counter && (counter.active || e.shiftKey)) return;
    const col = e.currentTarget;
    const from = minutesAt(e, col);
    // A finger creates on a tap only: a touch that travels is a scroll or a
    // swipe to the next week or day. A scroll the browser takes
    // (pointercancel) leaves no draft behind for the next tap to create.
    const touch = e.pointerType === 'touch';
    const x0 = e.clientX;
    const y0 = e.clientY;
    setDraft({ day, from, to: from + 60 });
    let moved = false;
    function stop() {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', stop);
      setDraft(null);
    }
    function move(ev: PointerEvent) {
      if (touch) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > TAP_SLOP_PX) stop();
        return;
      }
      const at = minutesAt(ev, col) + SNAP;
      moved = true;
      setDraft({ day, from: Math.min(from, at - SNAP), to: Math.max(from + SNAP, at) });
    }
    function up(ev: PointerEvent) {
      stop();
      const at = minutesAt(ev, col) + SNAP;
      const start = moved ? Math.min(from, at - SNAP) : from;
      const end = moved ? Math.max(from + SNAP, at) : from + 60;
      onCreate(day, timeFromMinutes(start), timeFromMinutes(Math.min(end, 1439)));
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', stop);
  }

  return (
    <div ref={grid} className="flex-1 min-h-0 flex flex-col select-none" onPointerLeave={counter?.active ? () => counter.hover(null) : undefined}>
      {/* The three rows reserve the same scrollbar gutter, or the hour grid's
          scrollbar narrows its columns and they drift from the day headers. */}
      <div className="shrink-0 grid border-b border-divider overflow-y-hidden [scrollbar-gutter:stable]" style={cols}>
        <div />
        {days.map((day) => {
          const counting = counter?.active ?? false;
          const countEnd = counting && (day === counter?.lo || day === counter?.hi);
          const countOpen = countEnd && !counter?.hiCounted && (day !== counter?.lo || counter.lo === counter.hi);
          const inCount = counting && counter?.lo != null && counter.hi != null && day > counter.lo && day < counter.hi;
          const badge = counting && counter?.badge?.day === day ? counter.badge.text : null;
          const head = renderDayHead?.(day);
          return (
            <div key={day} className="min-w-0 flex flex-col items-stretch">
            <button
              type="button"
              onClickCapture={countClick(day)}
              onClick={() => onPickDay(day)}
              onPointerEnter={countHover(day)}
              data-day={day}
              aria-label={formatInstant(dayAtNoon(day), 'date')}
              aria-current={day === today ? 'date' : undefined}
              aria-pressed={counting ? (countEnd && !countOpen) || inCount : undefined}
              className={`relative flex flex-col items-center py-1 text-pn-muted transition-colors ${
                countOpen ? 'ring-2 ring-inset ring-accent hover:bg-pn/5'
                  : countEnd ? 'ring-2 ring-inset ring-accent bg-accent/25' : inCount ? 'bg-accent/[0.16]' : 'hover:bg-pn/5'
              }`}
            >
              <span className="text-meta">{weekdayLabel(weekdayDate(weekdayOf(day)), 'short')}</span>
              <span className={`text-row font-semibold tabular-nums rounded-md px-1.5 ${day === today ? 'bg-accent-fill text-white' : 'text-pn'}`}>
                {dayAtNoon(day).getDate()}
              </span>
              {badge && <span className="absolute top-1 end-1 px-1 rounded bg-accent-fill text-white text-meta font-semibold tabular-nums">{badge}</span>}
            </button>
            {/* Beside the button, never inside it: the trackers' own button. */}
            {head && <div className="flex justify-center pb-1 min-w-0">{head}</div>}
            </div>
          );
        })}
      </div>
      <div className="shrink-0 relative grid border-b border-divider max-h-[30%] overflow-y-auto [scrollbar-gutter:stable]" style={cols}>
        <div className="text-meta text-pn-muted text-end pe-1.5 pt-1.5">{t('calendar.allDay')}</div>
        {days.map((day) => (
          <div
            key={day}
            onClickCapture={countClick(day)}
            onPointerEnter={countHover(day)}
            className={`relative min-w-0 min-h-9 p-1 flex flex-col gap-px border-s border-divider ${counter?.active ? 'cursor-pointer' : ''} ${day === today ? 'bg-accent/5' : ''}`}
          >
            {renderAllDay(day)}
          </div>
        ))}
        {renderBars(days)}
      </div>
      <div ref={scroller} onScroll={(e) => { scrollRef.current = e.currentTarget.scrollTop; }} className="flex-1 min-h-0 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]">
        <div className="relative grid" style={{ ...cols, height: 24 * HOUR_PX }}>
          <div className="relative">
            {Array.from({ length: 23 }, (_, i) => (
              <span key={i} className="absolute end-1.5 -translate-y-1/2 whitespace-nowrap text-meta text-pn-muted tabular-nums" style={{ top: (i + 1) * HOUR_PX }}>
                {formatInstant(new Date(2026, 0, 1, i + 1, 0), 'time')}
              </span>
            ))}
          </div>
          {days.map((day) => {
            const blocks = timedBlocks(day, shiftDay(day, -1), index, hidden);
            const nowTop = day === today ? ((now.getHours() * 60 + now.getMinutes()) / 60) * HOUR_PX : null;
            return (
              <div
                key={day}
                data-hours={day}
                onPointerDown={(e) => onPointerDown(e, day)}
                onClickCapture={countClick(day)}
                onPointerEnter={countHover(day)}
                onDragEnter={onDropAt ? (e) => { if (accepts?.(e)) { e.preventDefault(); setDropAt({ day, minutes: minutesAt(e, e.currentTarget) }); } } : undefined}
                onDragOver={onDropAt ? (e) => { if (accepts?.(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDropAt({ day, minutes: minutesAt(e, e.currentTarget) }); } } : undefined}
                onDragLeave={onDropAt ? (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropAt(null); } : undefined}
                onDrop={onDropAt ? (e) => { if (accepts?.(e)) { e.preventDefault(); setDropAt(null); onDropAt(e, day, timeFromMinutes(minutesAt(e, e.currentTarget))); } } : undefined}
                className={`relative border-s border-divider ${counter?.active ? 'cursor-pointer' : 'cursor-cell'} ${day === today ? 'bg-accent/5' : ''}`}
                style={{ backgroundImage: `repeating-linear-gradient(to bottom, transparent 0, transparent ${HOUR_PX - 1}px, var(--color-divider) ${HOUR_PX - 1}px, var(--color-divider) ${HOUR_PX}px)` }}
              >
                {blocks.map((b) => (
                  <div
                    key={`${b.entry.id}|${b.entry.occurrence ?? ''}|${b.carried ? 'c' : ''}`}
                    className="absolute px-px"
                    style={{
                      top: (b.start / 60) * HOUR_PX,
                      height: Math.max(18, ((b.end - b.start) / 60) * HOUR_PX - 1),
                      insetInlineStart: `${(b.col / b.cols) * 100}%`,
                      width: `${100 / b.cols}%`,
                    }}
                  >
                    {renderCard(b, day)}
                  </div>
                ))}
                {(() => {
                  const activeDraft = draft?.day === day
                    ? draft
                    : pendingDraft?.day === day
                      ? { day, from: minutesOf(pendingDraft.start), to: Math.max(minutesOf(pendingDraft.start) + SNAP, minutesOf(pendingDraft.end)) }
                      : null;
                  if (!activeDraft) return null;
                  return (
                    <div
                      aria-hidden="true"
                      className="absolute inset-x-1 rounded-md bg-accent/20 ring-1 ring-accent pointer-events-none text-meta text-accent-strong px-1.5 py-0.5 tabular-nums"
                      style={{ top: (activeDraft.from / 60) * HOUR_PX, height: ((activeDraft.to - activeDraft.from) / 60) * HOUR_PX }}
                    >
                      {formatInstant(new Date(2026, 0, 1, Math.floor(activeDraft.from / 60), activeDraft.from % 60), 'time')}
                    </div>
                  );
                })()}
                {dropAt?.day === day && (
                  <div aria-hidden="true" className="absolute inset-x-0 h-0.5 bg-accent pointer-events-none" style={{ top: (dropAt.minutes / 60) * HOUR_PX }} />
                )}
                {nowTop !== null && (
                  <div aria-label={t('calendar.now')} className="absolute inset-x-0 h-0.5 bg-danger pointer-events-none z-10" style={{ top: nowTop }}>
                    <span className="absolute -start-1 -top-[3px] w-2 h-2 rounded-full bg-danger" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
