import { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLineDown, ArrowLineUp, GridNine, ListDashes, Plus } from './icons';
import { MonthGrid, addDays, dayAtNoon, dayKindColor, monthCells, useWeekStart } from './MonthGrid';
import { CalendarItemRow, useEntryLook } from './JournalCalendar';
import { formatInstant, relativeDayName, toLocalIso } from './intlFormat';
import { intlLocale } from './languages';
import { SearchHighlights } from './search/Highlights';
import { textTermsMatcher } from './textMatch';
import { setItemDragImage, writeItemDrag, type ItemDragPayload } from './itemDrag';
import { taskOfEntry, writeCalDrag } from './calendarDrag';
import { useLongPressContextMenu, type ContextMenuAnchorEvent } from './ContextMenu';
import type { DayEntry, DayIndex } from './notesViewUtils';
import { dayNumber } from './schedule';
import { ReminderPermissionHint } from './notesView/useReminders';
import { useProgressiveReveal } from './useProgressiveReveal';
import { routeItemClick, suppressShiftTextSelection } from './itemList';
import { DayMarks, TrackersMenu, type CalendarTrackers } from './CalendarTrackers';
import { filterDayIndex, useHiddenKinds } from './calendarLegend';
import { CalendarKindsMenu } from './CalendarKindsMenu';
import { dayChips, entryKey, lanesUsed, weekBars } from './calendarLayout';
import { feedIdOf } from './calendarFeeds';
import { feedLookKey, lookOf } from './itemStyles';
import { LooksContext, useItemLookResolver } from './looks/LookGlyph';
import { Button, EmptyState, SETTINGS_TRACK, settingsSegClass } from './ui';
import { SearchCountStrip } from './ListFilterChips';
import { PhoneSheet } from './ui/misc';
import { TOUCH_ROW } from './touchTarget';
import { useMediaQuery } from './useIsMobile';
import { swallowNextTouchClick } from './usePopoverPosition';

/**
 * The Calendar pillar's agenda. It starts a week back, reaches two months
 * ahead, and grows both ways as it scrolls. On a phone a week strip heads it,
 * pulled down to a month by its grab bar or its title.
 */

const BACK_DAYS = 7;
const AHEAD_DAYS = 60;
const PAST_STEP_DAYS = 90;
const SEARCH_DAYS = 366;
const MAX_RANGE_DAYS = 3 * SEARCH_DAYS;
/** How far the grab bar travels before the strip opens or folds. */
const PULL_PX = 40;
const PHONE_CAL_VIEW_KEY = 'privacynotes.ui.phoneCalendarView';
const PHONE_CHIP_PX = 17;
const PHONE_NUMBER_PX = 28;
const NO_TAGS: readonly string[] = [];

type PhoneCalView = 'agenda' | 'month';

function readPhoneCalView(): PhoneCalView {
  try {
    return window.localStorage.getItem(PHONE_CAL_VIEW_KEY) === 'month' ? 'month' : 'agenda';
  } catch {
    return 'agenda';
  }
}

function writePhoneCalView(next: PhoneCalView): void {
  try {
    window.localStorage.setItem(PHONE_CAL_VIEW_KEY, next);
  } catch { /* ignore storage restrictions */ }
}

/** Compact colored title pill for a day cell in the portrait phone Month grid. */
function PhoneMonthChip({ entry, onTapDay }: { entry: DayEntry; onTapDay: () => void }) {
  const { t } = useTranslation('common');
  const { icon: ink } = useEntryLook(entry);
  const title = entry.title || t('state.untitled');
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onTapDay();
      }}
      style={ink}
      className={`shrink-0 w-full h-4 px-1 flex items-center rounded-[3px] text-meta leading-4 font-medium text-start overflow-hidden border-s-2 border-current bg-current/15 ${entry.repeating ? 'pn-repeat' : ''} ${dayKindColor(entry.kind)}`}
    >
      {/* Each title keeps its own direction, so a Persian or Hebrew title is cut at its end (#1226). */}
      <span data-slot="title" dir="auto" className="min-w-0 truncate text-pn">{title}</span>
    </button>
  );
}

/** Multi-day span bars spanning across a week row in the portrait phone Month grid. */
function PhoneMonthBars({
  days,
  index,
  weekCol,
  onOpen,
  onPickDay,
}: {
  days: readonly string[];
  index: DayIndex;
  weekCol: string;
  onOpen: (id: string, occurrence?: string) => void;
  onPickDay: (day: string) => void;
}) {
  const { t } = useTranslation('common');
  const { bars } = weekBars(days, index);
  const n = days.length;
  return (
    <>
      {bars.map((b) => {
        const title = b.entry.title || t('state.untitled');
        const span = b.endCol - b.startCol + 1;
        return (
          <PhoneMonthBarItem
            key={entryKey(b.entry)}
            entry={b.entry}
            title={title}
            lane={b.lane}
            startCol={b.startCol}
            span={span}
            totalCols={n}
            weekCol={weekCol}
            contStart={b.contStart}
            contEnd={b.contEnd}
            onClick={() => {
              if (span > 1) onOpen(b.entry.id, b.entry.occurrence ?? b.entry.span?.start);
              else onPickDay(days[b.startCol]!);
            }}
          />
        );
      })}
    </>
  );
}

function PhoneMonthBarItem({
  entry,
  title,
  lane,
  startCol,
  span,
  totalCols,
  weekCol,
  contStart,
  contEnd,
  onClick,
}: {
  entry: DayEntry;
  title: string;
  lane: number;
  startCol: number;
  span: number;
  totalCols: number;
  weekCol: string;
  contStart: boolean;
  contEnd: boolean;
  onClick: () => void;
}) {
  const { icon: ink } = useEntryLook(entry);
  return (
    <div
      className={`absolute h-4 z-[1] px-0.5 ${dayKindColor(entry.kind)}`}
      style={{
        ...ink,
        top: PHONE_NUMBER_PX + lane * PHONE_CHIP_PX,
        insetInlineStart: `calc(${weekCol} + (100% - ${weekCol}) * ${startCol} / ${totalCols})`,
        width: `calc((100% - ${weekCol}) * ${span} / ${totalCols})`,
      }}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        className={`w-full h-full flex items-center px-1 text-meta leading-4 font-medium bg-current/20 border-s-2 border-current text-start truncate ${entry.repeating ? 'pn-repeat' : ''} ${contStart ? 'rounded-s-none border-s-0' : 'rounded-s-[3px]'} ${contEnd ? 'rounded-e-none' : 'rounded-e-[3px]'}`}
      >
        <span data-slot="title" dir="auto" className="min-w-0 truncate text-pn">{title}</span>
      </button>
    </div>
  );
}

/**
 * Next past window size when loading earlier days. Expands by at
 * least `step` days; when that slice holds no matching items (e.g. filtered to
 * Birthdays only), scans earlier up to `max` so one action lands on the next
 * earlier item instead of stepping through empty months.
 */
export function nextPastRange(
  currentBack: number,
  today: string,
  index: DayIndex,
  step = PAST_STEP_DAYS,
  max = MAX_RANGE_DAYS,
): number {
  if (currentBack >= max) return max;
  const target = Math.min(currentBack + step, max);
  for (let i = currentBack + 1; i <= target; i++) {
    if (index.has(addDays(today, -i))) return target;
  }
  for (let i = target + 1; i <= max; i++) {
    if (index.has(addDays(today, -i))) return Math.min(i + 14, max);
  }
  return max;
}

type Props = {
  index: DayIndex;
  /** The trackers shown on the days: their values in each day's header, and
   *  the Trackers switches beside the phone's strip, where the large month
   *  and its legend never show. */
  trackers?: CalendarTrackers | null;
  onOpen: (id: string, occurrence?: string) => void;
  /** Opens the new-event sheet for a specific day (portrait Month grid day drawer). */
  onAdd?: (day: string) => void;
  search: string;
  /** The view and space the agenda draws (`placeScope`); a new one lands on
   *  Today, as a new search does, so a switch of space never keeps an offset
   *  the other space's list clamped. */
  place?: string | null;
  /** The week strip above the agenda, on a phone. */
  strip: boolean;
  /** The strip's week numbers (the synced `calendar.weekNumbers`). */
  weekNumbers?: boolean;
  /** Bumped by the Calendar header's Today button or shortcut to scroll back to today. */
  todaySignal?: number;
  /** What a row drags: its id and its note-link, for a drop on a day of a
   *  calendar, a folder or an editor. */
  dragPayload?: (id: string) => ItemDragPayload;
  /** A row's right-click menu: the item menu, at the occurrence. A dated
   *  checkbox's row also opens it on a long press: on a phone it is the only
   *  way to move one. */
  onItemMenu?: (e: ContextMenuAnchorEvent, entry: DayEntry) => void;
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

export default function CalendarAgenda({ index, onOpen, onAdd, search, place = null, strip, weekNumbers, todaySignal = 0, dragPayload, onItemMenu, selection, trackers = null }: Props) {
  const { t } = useTranslation('shell');
  const today = toLocalIso(new Date());
  const weekStart = useWeekStart();
  const hiddenKinds = useHiddenKinds();
  const shown = useMemo(() => filterDayIndex(index, hiddenKinds), [index, hiddenKinds]);
  const lookFor = useItemLookResolver();
  // A dated checkbox takes no part in the selection, so its long press is
  // free for its menu (iOS fires no `contextmenu` on touch).
  const taskMenuProps = useLongPressContextMenu<DayEntry>((e, entry) => onItemMenu?.(e, entry));
  const { styles: lookStyles } = useContext(LooksContext);
  // Resolve each entry's own color (event/note color, tag/folder tint, or feed color)
  // so mini-calendar dots reflect what matters instead of identical teal dots.
  const markedForStrip = useMemo(() => ({
    has: (day: string) => shown.has(day),
    entriesOf: (day: string) => shown.entriesOf(day).map((e) => {
      if (e.feed) {
        const fid = feedIdOf(e.id);
        const c = fid ? lookOf(lookStyles, feedLookKey(fid))?.color : null;
        return c ? { ...e, color: `var(--pn-label-${c}-ink)` } : e;
      }
      const c = lookFor({ id: e.id, tags: e.tags ?? NO_TAGS, folderId: e.folderId ?? null }).icon?.color;
      return typeof c === 'string' ? { ...e, color: c } : e;
    }),
  }), [shown, lookFor, lookStyles]);
  const [phoneView, setPhoneView] = useState<PhoneCalView>(() => readPhoneCalView());
  const setPhoneViewAndSave = useCallback((next: PhoneCalView) => {
    setPhoneView(next);
    writePhoneCalView(next);
  }, []);
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const monthWrapRef = useRef<HTMLDivElement | null>(null);
  const [cellH, setCellH] = useState(96);
  const [back, setBack] = useState(BACK_DAYS);
  const [ahead, setAhead] = useState(AHEAD_DAYS);
  const [weeks, setWeeks] = useState<1 | 6>(1);
  const [stripDay, setStripDay] = useState(today);
  const [stripFocus, setStripFocus] = useState(today);
  const [todayOut, setTodayOut] = useState<'above' | 'below' | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const pending = useRef<string | null>(today);
  const tail = useRef<HTMLDivElement | null>(null);
  const prependRef = useRef<{
    anchorDay: string | null;
    anchorOffset: number;
    scrollHeight: number;
    scrollTop: number;
    revealNewlyLoaded: boolean;
  } | null>(null);
  const lastScrollTop = useRef(0);
  // Remember the agenda's scroll offset across `display: none` hide/show on
  // phones (WebKit drops scrollTop to 0 when the list pane hides while viewing
  // an item).
  const savedScrollRef = useRef<{ scrollTop: number; wasHidden: boolean }>({ scrollTop: 0, wasHidden: false });
  // Only allow upward-scroll auto-load after a real user scroll gesture, so
  // focus restoration or layout shifts when closing a modal never pull months
  // of past days above the viewport.
  const userGestureAt = useRef(0);
  const query = search.trim();
  const reveal = useProgressiveReveal();
  const showPhoneMonth = strip && phoneView === 'month' && !query;

  // Measure the portrait full-month grid's cell height so each day cell renders
  // whole colored title pills + "+N more" without clipping mid-chip.
  useLayoutEffect(() => {
    if (!showPhoneMonth) return;
    const host = monthWrapRef.current;
    if (!host) return;
    const measure = () => {
      const cell = host.querySelector<HTMLElement>('[data-cell]');
      if (cell && cell.clientHeight > 0) setCellH(cell.clientHeight);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(host);
    return () => ro.disconnect();
  }, [showPhoneMonth, stripFocus]);

  const days = useMemo(() => {
    const past = query ? 2 * SEARCH_DAYS : back;
    const forward = query ? 2 * SEARCH_DAYS : ahead;
    const match = query ? textTermsMatcher(query) : null;
    const range: string[] = [];
    for (let i = -past; i <= forward; i++) range.push(addDays(today, i));
    // A search also reaches every dated item outside the window (#1294); only
    // repeating events and yearly contact dates, which never end, stay inside it.
    if (match) {
      const first = range[0]!;
      const last = range[range.length - 1]!;
      const outside = (shown.datedDays?.() ?? []).filter((d) => d < first || d > last).sort();
      range.unshift(...outside.filter((d) => d < first));
      range.push(...outside.filter((d) => d > last));
    }
    const out: { day: string; entries: readonly DayEntry[]; offset: number }[] = [];
    let offset = 0;
    for (const day of range) {
      let entries = shown.has(day) ? byTime(shown.entriesOf(day)) : [];
      if (match) entries = entries.filter((e) => match(e.title));
      // Today always has its header, so the agenda has an anchor.
      if (entries.length || (day === today && !query)) {
        out.push({ day, entries, offset });
        offset += entries.length + 1;
      }
    }
    return out;
  }, [shown, today, back, ahead, query]);

  /** The events in agenda order, once each, for a shift-click range. */
  const eventOrder = useMemo(
    () => [...new Set(days.flatMap((d) => d.entries.filter((e) => e.kind === 'event' && !e.feed).map((e) => e.id)))],
    [days],
  );

  function openRow(entry: DayEntry, e: React.MouseEvent) {
    const open = () => {
      if (scroller.current && scroller.current.scrollTop > 0) {
        savedScrollRef.current = { scrollTop: scroller.current.scrollTop, wasHidden: true };
      }
      onOpen(entry.id, entry.occurrence ?? entry.span?.start);
    };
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
  const searchResultCount = query ? days.reduce((sum, d) => sum + d.entries.length, 0) : 0;
  useLayoutEffect(() => {
    reveal.reset();
    pending.current = query ? null : today;
    prependRef.current = null;
    if (scroller.current) scroller.current.scrollTop = 0;
    lastScrollTop.current = 0;
    if (!query) reveal.ensure(days.find((d) => d.day === today)?.offset ?? 0);
    // A changed index keeps the reading position and revealed rows; a new space (`place`) starts at Today.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, today, place]);

  // Hold the reader's place when earlier days prepend above the viewport.
  // Clicking "Show earlier" scrolls up into the newly loaded slice so the result
  // is immediately visible; upward-scroll auto-load anchors to the same day
  // element so progressive reveal or spacer changes never jump into the past.
  useLayoutEffect(() => {
    const snap = prependRef.current;
    if (!snap) return;
    const anchorRow = snap.anchorDay ? days.find((d) => d.day >= snap.anchorDay!) : days.find((d) => d.day === today);
    if (anchorRow && anchorRow.offset + 20 >= reveal.visible) {
      reveal.ensure(anchorRow.offset + 40);
      return;
    }
    prependRef.current = null;
    const root = scroller.current;
    if (!root) return;
    const anchorEl = snap.anchorDay
      ? root.querySelector<HTMLElement>(`[data-agenda-day="${snap.anchorDay}"]`)
      : null;
    if (anchorEl) {
      const targetTop = Math.max(0, anchorEl.offsetTop - snap.anchorOffset);
      root.scrollTop = snap.revealNewlyLoaded
        ? Math.max(0, targetTop - Math.round((root.clientHeight || 400) * 0.65))
        : targetTop;
      lastScrollTop.current = root.scrollTop;
      return;
    }
    const delta = root.scrollHeight - snap.scrollHeight;
    if (delta > 0) {
      root.scrollTop = snap.revealNewlyLoaded
        ? Math.max(0, delta - Math.min(delta, Math.round((root.clientHeight || 400) * 0.65)))
        : snap.scrollTop + delta;
      lastScrollTop.current = root.scrollTop;
      savedScrollRef.current.scrollTop = root.scrollTop;
    }
  }, [days, reveal.visible, reveal.ensure, today]);

  // The space under the last day: enough for today's header to reach the top
  // when few days follow it. Also restores scrollTop after the
  // list pane comes back from `display: none` in WebKit/iOS.
  useLayoutEffect(() => {
    const root = scroller.current;
    const spacer = tail.current;
    if (!root || !spacer) return;
    let rafId = 0;
    const restore = () => {
      if (root.clientHeight === 0) {
        savedScrollRef.current.wasHidden = true;
        return;
      }
      const restoring = savedScrollRef.current.wasHidden;
      const target = savedScrollRef.current.scrollTop;
      // The spacer's top is the list's end; scrollHeight never reads below
      // the pane's height, so it cannot measure a short list.
      const el = root.querySelector<HTMLElement>(`[data-agenda-day="${today}"]`);
      const end = spacer.offsetTop;
      const below = end - (el?.offsetTop ?? 0);
      const effectiveTop = restoring && root.scrollTop === 0 ? target : root.scrollTop;
      const keep = effectiveTop + root.clientHeight - end;
      spacer.style.height = `${Math.max(0, root.clientHeight - below, keep)}px`;
      if (restoring && target > 0) {
        savedScrollRef.current.wasHidden = false;
        if (root.scrollTop === 0) {
          root.scrollTop = target;
          lastScrollTop.current = root.scrollTop;
          // WebKit can apply a post-layout scroll reset on the frame after
          // `display: none` lifts; re-apply once on the next frame if needed.
          if (rafId) cancelAnimationFrame(rafId);
          rafId = requestAnimationFrame(() => {
            rafId = 0;
            if (root.clientHeight > 0 && root.scrollTop === 0) {
              root.scrollTop = target;
              lastScrollTop.current = root.scrollTop;
            }
          });
        }
      }
    };
    restore();
    const ro = new ResizeObserver(restore);
    ro.observe(root);
    // WebKit does not always fire a 0x0 ResizeObserver callback when an
    // ancestor flips to `display: none`; IntersectionObserver fires reliably on
    // both hide and show.
    const io = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(([entry]) => {
          if (!entry) return;
          if (!entry.isIntersecting && root.clientHeight === 0) {
            savedScrollRef.current.wasHidden = true;
          } else if (entry.isIntersecting) {
            restore();
          }
        })
      : null;
    io?.observe(root);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
      io?.disconnect();
    };
  }, [days, reveal.visible, today, query, showPhoneMonth]);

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
      // When Today is already the first day in the list (no items in the initial
      // past window), leave the subtle "Show earlier" button visible at the top.
      const keepTop = day === today && days[0]?.day === today && !query;
      scroller.current.scrollTop = keepTop ? 0 : el.offsetTop;
      lastScrollTop.current = scroller.current.scrollTop;
      savedScrollRef.current.scrollTop = scroller.current.scrollTop;
      pending.current = null;
    }
  }, [days, reveal.visible, reveal.ensure, today, query, showPhoneMonth]);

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
  }, [days, today, reveal.visible, showPhoneMonth]);

  function loadEarlier(revealNewlyLoaded: boolean) {
    const next = nextPastRange(back, today, shown);
    if (next <= back) return;
    const root = scroller.current;
    if (root) {
      const headers = Array.from(root.querySelectorAll<HTMLElement>('[data-agenda-day]'));
      const firstVisible = headers.find((h) => h.offsetTop + h.offsetHeight >= root.scrollTop) ?? headers[0] ?? null;
      prependRef.current = {
        anchorDay: firstVisible?.dataset.agendaDay ?? null,
        anchorOffset: firstVisible ? firstVisible.offsetTop - root.scrollTop : 0,
        scrollHeight: root.scrollHeight,
        scrollTop: root.scrollTop,
        revealNewlyLoaded,
      };
    }
    setBack(next);
  }

  function goTo(day: string) {
    const diff = dayNumber(day) - dayNumber(today);
    let expanding = false;
    if (diff > ahead) {
      setAhead(Math.min(diff + 14, MAX_RANGE_DAYS));
      expanding = true;
    }
    if (-diff > back) {
      setBack(Math.min(-diff + 14, MAX_RANGE_DAYS));
      expanding = true;
    }
    pending.current = day;
    if (expanding) return;
    const target = days.find((d) => d.day >= day);
    if (target) reveal.ensure(target.offset);
    const el = scroller.current?.querySelector<HTMLElement>(`[data-agenda-day="${day}"]`)
      ?? [...(scroller.current?.querySelectorAll<HTMLElement>('[data-agenda-day]') ?? [])].find((h) => (h.dataset.agendaDay ?? '') >= day);
    if (el && scroller.current) {
      scroller.current.scrollTo({ top: el.offsetTop, behavior: 'smooth' });
      pending.current = null;
    }
  }

  /** Return both the mini-calendar and the agenda list to today. */
  function returnToToday() {
    setStripFocus(today);
    setStripDay(today);
    if (days.some((d) => d.day === today)) goTo(today);
  }

  // Scroll today to the top when the Calendar pane's Today button or shortcut fires.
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
    const recentUserGesture = Date.now() - userGestureAt.current < 1000;
    // WebKit resets scrollTop to 0 when the list pane hides (`display: none`) and
    // can fire a synthetic scroll(0) on return before ResizeObserver runs.
    if (savedScrollRef.current.wasHidden && el.clientHeight > 0 && el.scrollTop === 0 && savedScrollRef.current.scrollTop > 0 && !recentUserGesture) {
      el.scrollTop = savedScrollRef.current.scrollTop;
      lastScrollTop.current = el.scrollTop;
      savedScrollRef.current.wasHidden = false;
      return;
    }
    const scrollingUp = el.scrollTop < lastScrollTop.current;
    lastScrollTop.current = el.scrollTop;
    if (el.clientHeight > 0 && (el.scrollTop > 0 || !savedScrollRef.current.wasHidden || recentUserGesture)) {
      savedScrollRef.current.scrollTop = el.scrollTop;
      if (el.scrollTop > 0) savedScrollRef.current.wasHidden = false;
    }
    reveal.onScroll(el, totalRows);
    if (!query && recentUserGesture && scrollingUp && el.scrollTop < 160 && back < MAX_RANGE_DAYS && !prependRef.current) loadEarlier(false);
    if (!query && reveal.visible >= totalRows && el.scrollTop + el.clientHeight > el.scrollHeight - 400) setAhead((n) => Math.min(n + AHEAD_DAYS, MAX_RANGE_DAYS));
  }

  /** The grab bar: a drag down past `PULL_PX` opens the month, up folds it,
   *  and anything shorter is a tap that toggles. The fold moves the agenda
   *  under the finger before the browser sends its click, so that click is
   *  swallowed and never opens the row now under it. */
  function onGrab(e: React.PointerEvent) {
    const y0 = e.clientY;
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const done = () => {
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', done);
    };
    const up = (ev: PointerEvent) => {
      done();
      const dy = ev.clientY - y0;
      if (dy > PULL_PX) setWeeks(6);
      else if (dy < -PULL_PX) setWeeks(1);
      else setWeeks((w) => (w === 6 ? 1 : 6));
      swallowNextTouchClick();
    };
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', done);
  }

  /** Compact Agenda / Month switch for portrait phones. */
  const phoneViewSwitch = strip ? (
    <div
      role="group"
      aria-label={t('calendar.viewLabel')}
      data-phone-cal-view={phoneView}
      className={`${SETTINGS_TRACK} !p-0.5 shrink-0 ms-auto`}
    >
      <button
        type="button"
        aria-pressed={phoneView === 'agenda'}
        aria-label={t('calendar.showAgenda')}
        onClick={() => { setPhoneViewAndSave('agenda'); pending.current = stripDay; }}
        className={`${settingsSegClass(phoneView === 'agenda', false)} !px-2 !py-1 inline-flex items-center justify-center`}
      >
        <ListDashes size={15} aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-pressed={phoneView === 'month'}
        aria-label={t('calendar.views.month')}
        onClick={() => setPhoneViewAndSave('month')}
        className={`${settingsSegClass(phoneView === 'month', false)} !px-2 !py-1 inline-flex items-center justify-center`}
      >
        <GridNine size={15} aria-hidden="true" />
      </button>
    </div>
  ) : null;

  // A mouse shows a longer month name. Leave room for Show today even
  // before stepping away, so the controls stay put on the next tap.
  const narrow = useMediaQuery('(max-width: 379px), (hover: hover) and (max-width: 431px)');
  const tight = useMediaQuery('(max-width: 499px)');
  const wideTools = hiddenKinds.size > 0 || (trackers?.shown.length ?? 0) > 1;
  const separateTools = narrow || (tight && wideTools);
  const stripTools = (
    <div className={`flex items-center ${separateTools ? (showPhoneMonth ? 'gap-4 px-4 pt-2' : 'gap-4 mb-2') : 'gap-1.5'}`}>
      <CalendarKindsMenu hiddenKinds={hiddenKinds} />
      {trackers && trackers.choices.length > 0 && <TrackersMenu trackers={trackers} />}
      {phoneViewSwitch}
    </div>
  );

  if (showPhoneMonth) {
    const weekCol = weekNumbers ? '2rem' : '0px';
    const cells = monthCells(stripFocus, weekStart);
    const rowLanes = new Map<string, { lanes: number; over: Map<string, number> }>();
    for (let i = 0; i < cells.length; i += 7) {
      const weekDays = cells.slice(i, i + 7);
      const { bars, hidden: over } = weekBars(weekDays, shown);
      for (const d of weekDays) rowLanes.set(d, { lanes: lanesUsed(bars), over });
    }
    const pickedEntries = pickedDay ? byTime(shown.entriesOf(pickedDay)) : [];
    const pickedMixed = new Set(pickedEntries.map((e) => e.space)).size > 1;
    return (
      <div ref={monthWrapRef} data-phone-month-grid="" className="relative flex-1 min-h-0 flex flex-col">
        <ReminderPermissionHint />
        {separateTools && stripTools}
        <div className="flex-1 min-h-0 flex flex-col">
          <MonthGrid
            size="large"
            marked={markedForStrip}
            focus={stripFocus}
            onFocusChange={setStripFocus}
            onToday={() => { setStripFocus(today); setStripDay(today); }}
            onPick={(day) => { setStripDay(day); setPickedDay(day); }}
            onAdd={(day) => { setStripDay(day); setPickedDay(day); }}
            headerEnd={!separateTools && stripTools}
            weekNumbers={weekNumbers}
            renderDay={(day) => {
              const row = rowLanes.get(day);
              const lanes = row?.lanes ?? 0;
              const fit = Math.max(1, Math.floor((cellH - PHONE_NUMBER_PX - 4 - lanes * PHONE_CHIP_PX) / PHONE_CHIP_PX));
              const { chips, more } = dayChips(shown.entriesOf(day), fit, row?.over.get(day) ?? 0);
              return (
                <>
                  {lanes > 0 && <div aria-hidden="true" style={{ height: lanes * PHONE_CHIP_PX }} className="shrink-0" />}
                  {chips.map((e) => (
                    <PhoneMonthChip key={entryKey(e)} entry={e} onTapDay={() => { setStripDay(day); setPickedDay(day); }} />
                  ))}
                  {more > 0 && (
                    <button
                      type="button"
                      onClick={(ev) => { ev.stopPropagation(); setStripDay(day); setPickedDay(day); }}
                      className="shrink-0 self-start px-0.5 text-meta font-semibold text-accent"
                    >
                      +{more}
                    </button>
                  )}
                </>
              );
            }}
            renderWeek={(weekDays) => (
              <PhoneMonthBars
                days={weekDays}
                index={shown}
                weekCol={weekCol}
                onOpen={onOpen}
                onPickDay={(day) => { setStripDay(day); setPickedDay(day); }}
              />
            )}
          />
        </div>
        {pickedDay && (
          <PhoneSheet
            onClose={() => setPickedDay(null)}
            title={formatInstant(dayAtNoon(pickedDay), 'weekdayDate')}
            footer={onAdd ? (
              <Button
                variant="primary"
                icon={<Plus aria-hidden="true" />}
                onClick={() => {
                  const target = pickedDay;
                  setPickedDay(null);
                  onAdd(target);
                }}
                className="w-full"
              >
                {t('calendar.newOnDay')}
              </Button>
            ) : undefined}
          >
            {pickedEntries.length === 0 ? (
              <EmptyState compact>{t('calendar.nothingToday')}</EmptyState>
            ) : (
              <div className="flex flex-col gap-0.5 pb-1">
                {pickedEntries.map((entry) => (
                  <CalendarItemRow
                    key={`${entry.id}|${entry.occurrence ?? ''}${entry.taskLine !== undefined ? `|t${entry.taskLine}` : ''}`}
                    entry={entry}
                    day={pickedDay}
                    mixed={pickedMixed}
                    size="agenda"
                    onOpen={(e) => {
                      setPickedDay(null);
                      onOpen(e.id, e.occurrence ?? e.span?.start);
                    }}
                    onMenu={onItemMenu}
                    dragProps={taskOfEntry(entry) && onItemMenu ? taskMenuProps(entry) : undefined}
                  />
                ))}
              </div>
            )}
          </PhoneSheet>
        )}
      </div>
    );
  }

  return (
    <div className="relative flex-1 min-h-0 flex flex-col">
      <SearchCountStrip search={search} count={searchResultCount} />
      {strip && (
        <div className="flex flex-col flex-[0_1_auto] min-h-0 bg-surface-2 border-b border-divider">
          <div className="shrink min-h-0 overflow-y-auto overscroll-contain px-4 pt-2">
            {separateTools && stripTools}
            <MonthGrid
              marked={markedForStrip}
              selected={stripDay}
              focus={stripFocus}
              onFocusChange={setStripFocus}
              onShowToday={returnToToday}
              wide
              weekNumbers={weekNumbers}
              weeks={weeks}
              onToggleWeeks={() => setWeeks((w) => (w === 6 ? 1 : 6))}
              onPick={(day) => { setStripDay(day); goTo(day); }}
              headerEnd={!separateTools && stripTools}
            />
          </div>
          <div
            role="presentation"
            data-grab-bar=""
            onPointerDown={onGrab}
            className={`shrink-0 flex items-center justify-center px-4 py-2 touch-none cursor-grab ${TOUCH_ROW}`}
          >
            <span className="w-9 h-1 rounded-full bg-pn/20" />
          </div>
        </div>
      )}
      <ReminderPermissionHint />
      {/* Reserve space for the agenda and scope Today to it so short viewports never overlap the calendar. */}
      <div className={`relative flex flex-col ${strip ? 'flex-[1_0.75_9rem] min-h-16' : 'flex-1 min-h-0'}`}>
      <div
        ref={scroller}
        data-agenda-scroller=""
        onScroll={onScroll}
        onMouseDown={suppressShiftTextSelection}
        onWheel={() => { userGestureAt.current = Date.now(); }}
        onTouchMove={() => { userGestureAt.current = Date.now(); }}
        className="@container/agenda relative flex-1 min-h-0 overflow-y-auto overscroll-contain pb-16"
      >
        {!query && back < MAX_RANGE_DAYS && (
          <div className="px-4 pt-3 pb-1 flex justify-center">
            <Button
              variant="secondary"
              icon={<ArrowLineUp aria-hidden="true" />}
              onClick={() => loadEarlier(true)}
              data-agenda-earlier=""
            >
              {t('calendar.showEarlier')}
            </Button>
          </div>
        )}
        {days.length === 0 && <EmptyState compact>{t('notes:empty.noMatches')}</EmptyState>}
        <SearchHighlights query={query}>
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
                        {trackers && (trackers.shown.length > 0 || trackers.wellnessMark) && (
                          <span className="ms-auto self-center min-w-0 flex">
                            <DayMarks
                              day={day}
                              marks={trackers.marks(day)}
                              summary={trackers.dayWellness(day)}
                              wellnessMark={trackers.wellnessMark}
                              onOpenEntry={trackers.onOpenEntry}
                              onOpenDay={trackers.onOpenDay}
                              onOpenStats={trackers.onOpenStats}
                              dayEdit={trackers.dayEdit}
                              max={6}
                            />
                          </span>
                        )}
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
                          onMenu={onItemMenu}
                          dragProps={taskOfEntry(entry) ? {
                            // A dated checkbox drags its own line onto a day
                            // of the calendar beside the agenda, never into a
                            // folder or a note (calendarDrag.ts).
                            draggable: true,
                            onDragStart: (e: React.DragEvent<HTMLButtonElement>) => {
                              writeCalDrag(e.dataTransfer, { id: entry.id, grab: day, task: taskOfEntry(entry) });
                              setItemDragImage(e.dataTransfer, e.currentTarget, 1);
                            },
                            ...(onItemMenu ? taskMenuProps(entry) : {}),
                          } : {
                            ...(entry.kind === 'contact' || entry.kind === 'vault' || entry.feed || !dragPayload ? {} : {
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
        </SearchHighlights>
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
    </div>
  );
}
