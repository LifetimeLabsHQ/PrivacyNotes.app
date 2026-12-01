import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLineDown } from './icons';
import { MonthGrid, addDays, dayAtNoon } from './MonthGrid';
import { CalendarItemRow } from './JournalCalendar';
import { formatInstant, relativeDayName, toLocalIso } from './intlFormat';
import { intlLocale } from './languages';
import { textTermsMatcher } from './textMatch';
import { setItemDragImage, writeItemDrag, type ItemDragPayload } from './itemDrag';
import type { DayEntry, DayIndex } from './notesViewUtils';
import { dayNumber } from './schedule';
import { ReminderPermissionHint } from './notesView/useReminders';
import { useProgressiveReveal } from './useProgressiveReveal';
import { routeItemClick } from './itemList';
import { DayMarks, TrackersMenu, type CalendarTrackers } from './CalendarTrackers';
import { Button, EmptyState } from './ui';

/**
 * The Calendar pillar's list pane: the agenda. The coming days with their
 * items, all-day first and then by time, under a sticky header per day. It
 * starts a week back and reaches two months ahead, and grows as it scrolls.
 * Days with nothing fold into one thin line. A Today pill floats in while
 * today is out of view. On a phone a week strip with dots heads it, pulled
 * down to a month by its grab bar or its title, and a tap on a day scrolls
 * the agenda there.
 * Spec: docs/internal/specs/calendar-pillar-spec.md (step 3)
 */

const BACK_DAYS = 7;
const AHEAD_DAYS = 60;
const SEARCH_DAYS = 366;
/** How far the grab bar travels before the strip opens or folds. */
const PULL_PX = 40;

type Props = {
  index: DayIndex;
  /** The trackers shown on the days: their values in each day's header, and
   *  the Trackers switches beside the phone's strip, where the large month
   *  and its legend never show. Spec: docs/internal/specs/tracker-focus-771.md (section 6) */
  trackers?: CalendarTrackers | null;
  onOpen: (id: string, occurrence?: string) => void;
  search: string;
  /** The week strip above the agenda, on a phone. */
  strip: boolean;
  /** The strip's week numbers (the synced `calendar.weekNumbers`). */
  weekNumbers?: boolean;
  /** Bumped by the Calendar header's Today button or shortcut to scroll back to today (#867). */
  todaySignal?: number;
  /** What a row drags: its id and its note-link, for a drop on a day of a
   *  calendar, a folder or an editor. */
  dragPayload?: (id: string) => ItemDragPayload;
  /** A row's right-click menu: the item menu, at the occurrence. */
  onItemMenu?: (e: React.MouseEvent, entry: DayEntry) => void;
  /** The list's multi-select (`useMultiSelect`). Only an event takes part: a
   *  dated note or task list belongs to its own list, and the calendar never
   *  trashes a document. A repeating event is one item, so a pick of one
   *  occurrence picks the series and marks every occurrence of it. */
  selection?: {
    mode: boolean;
    ids: ReadonlySet<string>;
    toggle: (id: string) => void;
    range: (id: string, order: readonly string[]) => void;
    longPress: (id: string) => void;
    longPressEnd: () => void;
  };
};

/** A day's items in time order. The index puts the open space first, which a
 *  month cell needs when it runs out of room; a list of times reads by time,
 *  whatever the space. The sort is stable, so equal times keep that order. */
function byTime(entries: readonly DayEntry[]): readonly DayEntry[] {
  return [...entries].sort((a, b) =>
    (a.span ? 0 : 1) - (b.span ? 0 : 1)
    || (a.time ? 1 : 0) - (b.time ? 1 : 0)
    || (a.time ?? '').localeCompare(b.time ?? ''));
}

/** A header's two parts: "Today", "Tomorrow" or "Yesterday" where one fits, and the date. */
function dayHeader(day: string, today: string): { word: string | null; date: string } {
  const loc = intlLocale();
  const offset = dayNumber(day) - dayNumber(today);
  const date = formatInstant(dayAtNoon(day), 'weekdayDate');
  if (offset === 0 || offset === 1 || offset === -1) {
    const word = relativeDayName(offset as -1 | 0 | 1);
    return { word: `${word.charAt(0).toLocaleUpperCase(loc)}${word.slice(1)}`, date };
  }
  return { word: null, date };
}

export default function CalendarAgenda({ index, onOpen, search, strip, weekNumbers, todaySignal = 0, dragPayload, onItemMenu, selection, trackers = null }: Props) {
  const { t } = useTranslation('shell');
  const today = toLocalIso(new Date());
  const [ahead, setAhead] = useState(AHEAD_DAYS);
  const [weeks, setWeeks] = useState<1 | 6>(1);
  const [stripDay, setStripDay] = useState(today);
  const [stripFocus, setStripFocus] = useState(today);
  const [todayOut, setTodayOut] = useState<'above' | 'below' | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const pending = useRef<string | null>(today);
  const tail = useRef<HTMLDivElement | null>(null);
  const query = search.trim();
  const reveal = useProgressiveReveal();

  const days = useMemo(() => {
    const back = query ? SEARCH_DAYS : BACK_DAYS;
    const forward = query ? SEARCH_DAYS : ahead;
    const match = query ? textTermsMatcher(query) : null;
    const out: { day: string; entries: readonly DayEntry[]; offset: number }[] = [];
    let offset = 0;
    for (let i = -back; i <= forward; i++) {
      const day = addDays(today, i);
      let entries = index.has(day) ? byTime(index.entriesOf(day)) : [];
      if (match) entries = entries.filter((e) => match(e.title));
      // Today always has its header, so the agenda has an anchor.
      if (entries.length || (day === today && !query)) {
        out.push({ day, entries, offset });
        offset += entries.length + 1;
      }
    }
    return out;
  }, [index, today, ahead, query]);

  /** The events in agenda order, once each, for a shift-click range. */
  const eventOrder = useMemo(
    () => [...new Set(days.flatMap((d) => d.entries.filter((e) => e.kind === 'event' && !e.feed).map((e) => e.id)))],
    [days],
  );

  function openRow(entry: DayEntry, e: React.MouseEvent) {
    const open = () => onOpen(entry.id, entry.occurrence ?? entry.span?.start);
    if (!selection || entry.kind !== 'event' || entry.feed) {
      if (!selection?.mode) open();
      return;
    }
    routeItemClick(e, selection.mode, {
      range: () => selection.range(entry.id, eventOrder),
      toggle: () => selection.toggle(entry.id),
      open,
    });
  }

  const lastDay = days[days.length - 1];
  const totalRows = lastDay ? lastDay.offset + lastDay.entries.length + 1 : 0;

  useLayoutEffect(() => {
    reveal.reset();
    pending.current = query ? null : today;
    if (scroller.current) scroller.current.scrollTop = 0;
    if (!query) reveal.ensure(days.find((d) => d.day === today)?.offset ?? 0);
    // A changed index keeps the reading position and revealed rows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, today]);

  // The space under the last day: enough for today's header to reach the top
  // when few days follow it (GitHub #822). It never shrinks under the reading
  // position: more days come in slices, and a shorter list would scroll up.
  // Set on the node, so no re-render.
  useLayoutEffect(() => {
    const root = scroller.current;
    const spacer = tail.current;
    if (!root || !spacer) return;
    const fit = () => {
      // The spacer's top is the list's end; scrollHeight never reads below
      // the pane's height, so it cannot measure a short list.
      const el = root.querySelector<HTMLElement>(`[data-agenda-day="${today}"]`);
      const end = spacer.offsetTop;
      const below = end - (el?.offsetTop ?? 0);
      const keep = root.scrollTop + root.clientHeight - end;
      spacer.style.height = `${Math.max(0, root.clientHeight - below, keep)}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(root);
    return () => ro.disconnect();
  }, [days, reveal.visible, today, query]);

  // Scroll a day's header to the top: today on open, a picked strip day.
  useLayoutEffect(() => {
    const day = pending.current;
    if (!day) return;
    const target = days.find((d) => d.day >= day);
    if (target && target.offset >= reveal.visible) {
      reveal.ensure(target.offset);
      return;
    }
    const el = scroller.current?.querySelector<HTMLElement>(`[data-agenda-day="${day}"]`)
      ?? [...(scroller.current?.querySelectorAll<HTMLElement>('[data-agenda-day]') ?? [])].find((h) => (h.dataset.agendaDay ?? '') >= day);
    if (el && scroller.current) {
      scroller.current.scrollTop = el.offsetTop;
      pending.current = null;
    }
  }, [days, reveal.visible, reveal.ensure]);

  // The Today pill: shown while today's header is out of view.
  useEffect(() => {
    const root = scroller.current;
    const el = root?.querySelector(`[data-agenda-day="${today}"]`);
    if (!root || !el) {
      setTodayOut(null);
      return;
    }
    const io = new IntersectionObserver(([entry]) => {
      if (!entry) return;
      if (entry.isIntersecting) setTodayOut(null);
      else setTodayOut(entry.boundingClientRect.top < (entry.rootBounds?.top ?? 0) ? 'above' : 'below');
    }, { root });
    io.observe(el);
    return () => io.disconnect();
  }, [days, today, reveal.visible]);

  function goTo(day: string) {
    if (dayNumber(day) - dayNumber(today) > ahead) setAhead(dayNumber(day) - dayNumber(today) + 14);
    pending.current = day;
    const target = days.find((d) => d.day >= day);
    if (target) reveal.ensure(target.offset);
    const el = scroller.current?.querySelector<HTMLElement>(`[data-agenda-day="${day}"]`)
      ?? [...(scroller.current?.querySelectorAll<HTMLElement>('[data-agenda-day]') ?? [])].find((h) => (h.dataset.agendaDay ?? '') >= day);
    if (el && scroller.current) {
      scroller.current.scrollTo({ top: el.offsetTop, behavior: 'smooth' });
      pending.current = null;
    }
  }

  /** Return both the mini-calendar and the agenda list to today (#997). */
  function returnToToday() {
    setStripFocus(today);
    setStripDay(today);
    if (days.some((d) => d.day === today)) goTo(today);
  }

  // Scroll today to the top when the Calendar pane's Today button or shortcut fires (#867).
  const lastTodaySignal = useRef(todaySignal);
  useEffect(() => {
    if (todaySignal === lastTodaySignal.current) return;
    lastTodaySignal.current = todaySignal;
    if (!days.some((d) => d.day === today)) return;
    setStripFocus(today);
    setStripDay(today);
    goTo(today);
    // Only run on a fresh Today trigger; query and day rollovers are handled above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todaySignal]);

  function onScroll(e: React.UIEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    reveal.onScroll(el, totalRows);
    if (!query && reveal.visible >= totalRows && el.scrollTop + el.clientHeight > el.scrollHeight - 400) setAhead((n) => Math.min(n + AHEAD_DAYS, 3 * SEARCH_DAYS));
  }

  /** The grab bar: a drag down past `PULL_PX` opens the month, up folds it. */
  function onGrab(e: React.PointerEvent) {
    const y0 = e.clientY;
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const up = (ev: PointerEvent) => {
      target.removeEventListener('pointerup', up);
      const dy = ev.clientY - y0;
      if (dy > PULL_PX) setWeeks(6);
      else if (dy < -PULL_PX) setWeeks(1);
      else if (Math.abs(dy) < 4) setWeeks((w) => (w === 6 ? 1 : 6));
    };
    target.addEventListener('pointerup', up);
  }

  return (
    <div className="relative flex-1 min-h-0 flex flex-col">
      {strip && (
        <div className="shrink-0 px-4 pt-2 bg-surface-2 border-b border-divider">
          <MonthGrid
            marked={index}
            selected={stripDay}
            focus={stripFocus}
            onFocusChange={setStripFocus}
            onShowToday={returnToToday}
            wide
            weekNumbers={weekNumbers}
            weeks={weeks}
            onToggleWeeks={() => setWeeks((w) => (w === 6 ? 1 : 6))}
            onPick={(day) => { setStripDay(day); goTo(day); }}
            {...(trackers && trackers.choices.length > 0 ? { headerEnd: <TrackersMenu trackers={trackers} /> } : {})}
          />
          <div
            role="presentation"
            onPointerDown={onGrab}
            className="flex justify-center py-2 touch-none cursor-grab"
          >
            <span className="w-9 h-1 rounded-full bg-pn/20" />
          </div>
        </div>
      )}
      <ReminderPermissionHint />
      <div ref={scroller} onScroll={onScroll} className="@container/agenda relative flex-1 min-h-0 overflow-y-auto overscroll-contain pb-16">
        {days.length === 0 && <EmptyState compact>{t('notes:empty.noMatches')}</EmptyState>}
        <ul>
          {days.filter((d) => d.offset < reveal.visible).map(({ day, entries, offset }, i) => {
            const prev = days[i - 1];
            const gap = prev ? dayNumber(day) - dayNumber(prev.day) - 1 : 0;
            const mixed = new Set(entries.map((e) => e.space)).size > 1;
            return (
              <Fragment key={day}>
                {gap > 1 && !query && (
                  <li aria-hidden="true" className="px-4 py-1.5 flex items-center gap-2 text-meta text-pn-muted/80">
                    <span className="h-px flex-1 bg-divider/60" />
                    {t('calendar.nothingFor', { count: gap })}
                    <span className="h-px flex-1 bg-divider/60" />
                  </li>
                )}
                <li data-agenda-day={day}>
                  {(() => {
                    // The relative word leads in the day's tone; the date
                    // follows in a quieter one, or leads itself.
                    const { word, date } = dayHeader(day, today);
                    const tone = day === today ? 'text-accent' : day < today ? 'text-pn-muted/70' : 'text-pn';
                    return (
                      <div className="sticky top-0 z-10 bg-surface-1/95 backdrop-blur-sm border-b border-divider/50 px-4 pt-2.5 pb-1.5 flex items-baseline gap-2 min-w-0">
                        {word && <span className={`text-compact font-semibold shrink-0 ${tone}`}>{word}</span>}
                        <span className={`text-compact truncate ${word ? 'text-pn-muted' : `font-semibold ${tone}`}`}>{date}</span>
                        {trackers && trackers.shown.length > 0 && <span className="ms-auto self-center min-w-0 flex"><DayMarks day={day} marks={trackers.marks(day)} onOpenEntry={trackers.onOpenEntry} onOpenStats={trackers.onOpenStats} max={6} /></span>}
                      </div>
                    );
                  })()}
                  {entries.length === 0 ? (
                    <p className="px-4 py-2.5 text-compact text-pn-muted">{t('calendar.nothingToday')}</p>
                  ) : (
                    <div className={`px-2 py-1.5 flex flex-col gap-0.5 ${day < today ? 'opacity-70' : ''}`}>
                      {entries.slice(0, Math.max(0, reveal.visible - offset - 1)).map((entry) => (
                        <CalendarItemRow
                          key={`${entry.id}|${entry.occurrence ?? ''}${entry.taskLine !== undefined ? `|t${entry.taskLine}` : ''}`}
                          entry={entry}
                          day={day}
                          mixed={mixed}
                          size="agenda"
                          onOpen={openRow}
                          onMenu={entry.taskLine === undefined ? onItemMenu : undefined}
                          dragProps={{
                            ...(entry.kind === 'contact' || entry.kind === 'vault' || entry.feed || entry.taskLine !== undefined || !dragPayload ? {} : {
                              draggable: true,
                              onDragStart: (e: React.DragEvent<HTMLButtonElement>) => {
                                const p = dragPayload(entry.id);
                                writeItemDrag(e.dataTransfer, p.ids, p.linkText);
                                setItemDragImage(e.dataTransfer, e.currentTarget, 1);
                              },
                            }),
                            // A long press selects, as in every list.
                            ...(selection && entry.kind === 'event' && !entry.feed ? {
                              onTouchStart: () => selection.longPress(entry.id),
                              onTouchEnd: selection.longPressEnd,
                              onTouchMove: selection.longPressEnd,
                              onTouchCancel: selection.longPressEnd,
                            } : {}),
                          }}
                          select={selection?.mode && entry.kind === 'event' && !entry.feed ? {
                            selected: selection.ids.has(entry.id),
                            onToggle: (e) => (e.shiftKey ? selection.range(entry.id, eventOrder) : selection.toggle(entry.id)),
                          } : undefined}
                        />
                      ))}
                    </div>
                  )}
                </li>
              </Fragment>
            );
          })}
        </ul>
        {!query && <div ref={tail} aria-hidden="true" />}
      </div>
      {todayOut && (
        <Button
          variant="primary"
          icon={<ArrowLineDown aria-hidden="true" className={todayOut === 'above' ? 'rotate-180' : ''} />}
          onClick={returnToToday}
          className="absolute bottom-4 start-1/2 -translate-x-1/2 rtl:translate-x-1/2 z-20 !rounded-full !bg-accent-fill !text-white !border-transparent shadow-lg !px-3 !py-1.5 !text-compact"
        >
          {(() => { const w = relativeDayName(0); return `${w.charAt(0).toLocaleUpperCase(intlLocale())}${w.slice(1)}`; })()}
        </Button>
      )}
    </div>
  );
}
