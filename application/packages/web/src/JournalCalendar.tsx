import { TOUCH_TARGET } from './touchTarget';
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentProps, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ArrowsOutSimple, BellSimple, Calendar, Gift, Globe, Heartbeat, Repeat } from './icons';
import { MoodMark } from './moodMark';
import { useSpaces } from './SpacesContext';
import { SpaceGlyph } from './SpaceSwitch';
import { typeGlyph } from './NoteRow';
import { HoverLabel } from './HoverLabel';
import { useEscapeToClose } from './useEscapeToClose';
import { usePopoverPosition } from './usePopoverPosition';
import { formatDay, formatInstant, toLocalIso } from './intlFormat';
import { Button, SectionEyebrow } from './ui';
import type { NewMenuOption } from './NewButton';
import { MonthGrid, dayAtNoon, dayKindColor } from './MonthGrid';
import type { DayEntry, DayIndex } from './notesViewUtils';
import { dayNumber } from './schedule';
import { PathGlyph, useFeedLook, useItemLook } from './looks/LookGlyph';
import { feedIdOf } from './calendarFeeds';
import { SelectBox, itemStateClass } from './listItem';
import { useToday } from './ListGroupHeader';

/**
 * Everything the calendar of dated items does, in one module: the pick rule,
 * the two device settings, the popover (Journals New button, footer button)
 * and the card at the top of the Journals, Notes, Tasks and All lists. Every
 * host reads one index of journal entries, notes, task lists and birthdays;
 * what differs is the type its first create button makes. How a
 * calendar looks lives in MonthGrid, and nothing here styles the grid itself.
 * The Entry date view of the entry menu is the one other host, because a pick
 * there moves an entry.
 *
 * Today has its own callback because it is not a backfill: the ordinary
 * new-entry path inherits the open folder, the active tag and the pinned
 * state of the list the user is standing in, and a dated entry deliberately
 * inherits none of that.
 * Spec: docs/internal/specs/journal-calendar.md, docs/internal/specs/note-date.md (section 4)
 */
type Props = {
  /** Every dated item, by day. */
  entries: DayIndex;
  /** Opens an existing item; a repeating one names the occurrence's day. */
  onOpen: (id: string, occurrence?: string) => void;
  /** Creates the host's type for an ISO day (yyyy-mm-dd). Never today's date. */
  onPick: (isoDate: string) => void;
  /** Creates the host's type for today. */
  onToday: () => void;
  /** The host's own type, named on the first create button of a picked day. */
  creates: 'journal' | 'note' | 'task' | 'event';
  /** Opens Quick add for an event on an ISO day. */
  onEvent: (isoDate: string) => void;
  /** Called when the user clicks outside or presses Escape. */
  onClose: () => void;
  /** The trigger button: the popover hangs off it and ignores clicks on it. */
  anchorRef: React.RefObject<HTMLElement | null>;
  /** Which edge of the trigger the popover lines up with. */
  align?: 'end' | 'center';
  /** Whether a Today row heads the grid. The New menu has one; the footer
   *  button does not, because today's cell already does the same. */
  todayRow?: boolean;
  /** Optional journal template quick-create rows shown below the calendar in the New popover. */
  templateOptions?: NewMenuOption[];
};

type DayHandlers = Pick<Props, 'entries' | 'onOpen' | 'onPick' | 'onToday' | 'creates' | 'onEvent'>;

/** What the host's create button does on a day: today is the host's
 *  ordinary new item, any other day a dated one.
 *  Spec: docs/internal/specs/note-date.md (section 4), docs/internal/issues/0552.md (Spec) */
export function createOnDay(day: string, { onPick, onToday }: Pick<DayHandlers, 'onPick' | 'onToday'>): void {
  if (day === toLocalIso(new Date())) onToday();
  else onPick(day);
}

/**
 * What a pick on any calendar day unfolds under the grid: the day, a button
 * for the host's own type and one for an event, then the day's items. Every
 * day can take a new item, whatever it already holds. Each button wears its
 * type's icon and color. The first button takes
 * the focus, so Enter creates; Escape folds the panel.
 * Spec: docs/internal/issues/0552.md (Spec)
 */
export type DayWellnessInfo = { mood: number | null; text: string; entryId: string };

function DayPanel({ day, handlers, wellness, onDone, onFold, inline = false }: {
  day: string;
  handlers: DayHandlers;
  wellness?: DayWellnessInfo | null;
  onDone: () => void;
  onFold: () => void;
  inline?: boolean;
}) {
  const { t } = useTranslation(['notes', 'shell']);
  const panel = useRef<HTMLDivElement | null>(null);
  // After the item list's own focus effect, which runs first as a child's.
  useEffect(() => {
    panel.current?.querySelector('button')?.focus();
  }, [day]);
  useEscapeToClose(onFold, true, inline);
  const held = handlers.entries.entriesOf(day).length > 0;
  const kinds = handlers.creates === 'event' ? (['event'] as const) : ([handlers.creates, 'event'] as const);
  return (
    <div ref={panel} className="mt-2 pt-2 border-t border-divider">
      <p className="text-compact font-medium text-pn">{formatDay(day, 'weekdayDate')}</p>
      <div className={`mt-1.5 grid gap-2 ${kinds.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
        {kinds.map((kind) => {
          const { Icon, color } = typeGlyph(kind);
          return (
            <Button
              key={kind}
              icon={<Icon aria-hidden="true" className={`shrink-0 ${color}`} />}
              aria-label={t(`shell:quickAdd.types.${kind}`)}
              onClick={() => {
                if (kind === 'event') handlers.onEvent(day);
                else createOnDay(day, handlers);
                onDone();
              }}
            >
              {t(`notes:newMenu.${kind}`)}
            </Button>
          );
        })}
      </div>
      {wellness && wellness.text && (
        <button
          type="button"
          onClick={() => { handlers.onOpen(wellness.entryId); onDone(); }}
          className="mt-1.5 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-compact text-start text-pn hover:bg-pn/5 transition"
        >
          {wellness.mood !== null ? (
            <MoodMark mood={wellness.mood} size={20} />
          ) : (
            <Heartbeat aria-hidden="true" className="shrink-0 text-accent" />
          )}
          <span className="min-w-0 flex-1 truncate text-pn-muted">{wellness.text}</span>
        </button>
      )}
      {held && (
        <div className="mt-1.5">
          <DayChooser
            bare
            inline={inline}
            day={day}
            entries={handlers.entries}
            onOpen={(e) => { handlers.onOpen(e.id, e.occurrence); onDone(); }}
            onFold={onFold}
          />
        </div>
      )}
    </div>
  );
}

/** A time of day ("15:00") as the clock setting writes it. */
export function timeLabel(day: string, time: string): string {
  const d = dayAtNoon(day);
  d.setHours(Number(time.slice(0, 2)), Number(time.slice(3, 5)), 0, 0);
  return formatInstant(d, 'time');
}

/** The single clock time a multi-day timed event shows on its first or last
 *  day, or null on middle / all-day spans. */
function spanBoundaryTime(entry: DayEntry, day: string): string | null {
  if (!entry.span) return null;
  if (day === entry.span.start && entry.time) return timeLabel(day, entry.time);
  if (day === entry.span.end && entry.timeEnd) return timeLabel(day, entry.timeEnd);
  return null;
}

/** What an item's row says about its time on a day: "day 2 of 3" for a
 *  multi-day item (with the start/end time on its first/last day), its time
 *  or its time range, or nothing for an all-day one. */
function entryWhen(entry: DayEntry, day: string, t: (...args: [key: string] | [key: string, opts: Record<string, unknown>]) => string): string {
  if (entry.span) {
    const dayOf = t('notes:noteRow.dayOf', {
      n: dayNumber(day) - dayNumber(entry.span.start) + 1,
      total: dayNumber(entry.span.end) - dayNumber(entry.span.start) + 1,
    });
    const edgeTime = spanBoundaryTime(entry, day);
    return edgeTime ? `${dayOf} · ${edgeTime}` : dayOf;
  }
  if (!entry.time) return '';
  return entry.timeEnd ? `${timeLabel(day, entry.time)} - ${timeLabel(day, entry.timeEnd)}` : timeLabel(day, entry.time);
}

/**
 * One item of a day, the one row every calendar list draws: the unfolded day
 * under a grid, the "+N more" popover and the agenda. Its type's icon and
 * color (a birthday wears a gift, because the user icon names a space), the
 * stored title only, so an item behind a PIN shows nothing from inside it,
 * then its time, a bell for alerts, the repeat glyph, and on a day that mixes
 * the spaces its space's icon.
 * Spec: docs/internal/specs/note-date.md (section 4), docs/internal/specs/calendar-pillar-spec.md (section 5)
 */
const NO_TAGS: readonly string[] = [];

/** A calendar item's look (useItemLook), from the tags and folder the entry
 *  carries; an event of a subscribed calendar wears its calendar's (#811). */
export function useEntryLook(entry: DayEntry) {
  const item = useItemLook(entry.id, entry.tags ?? NO_TAGS, entry.folderId ?? null);
  const feed = useFeedLook(entry.feed ? feedIdOf(entry.id) : null);
  return feed ?? item;
}

export function CalendarItemRow({ entry, day, mixed, onOpen, onMenu, onKeyDown, rowRef, size = 'small', dragProps, select }: {
  entry: DayEntry;
  /** The item's right-click menu, as every list row has it. */
  onMenu?: (e: React.MouseEvent, entry: DayEntry) => void;
  /** The day the row stands on, for its time and "day 2 of 3". */
  day: string;
  mixed: boolean;
  onOpen: (entry: DayEntry, e: React.MouseEvent) => void;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  rowRef?: (el: HTMLButtonElement | null) => void;
  /** `agenda` is the taller row of the list pane. */
  size?: 'small' | 'agenda';
  dragProps?: React.HTMLAttributes<HTMLButtonElement> & { draggable?: boolean };
  /** The agenda in selection mode: the list's check box and selected tint.
   *  Absent for a row that cannot be selected. */
  select?: { selected: boolean; onToggle: (e: React.MouseEvent) => void };
}) {
  const { t } = useTranslation(['shell', 'common', 'notes']);
  const { spaceName } = useSpaces();
  const { Icon: TypeGlyph } = typeGlyph(entry.kind);
  const color = dayKindColor(entry.kind);
  // An event of a subscribed calendar wears a globe (#619).
  const Glyph = entry.feed ? Globe : entry.kind === 'contact' ? Gift : TypeGlyph;
  // The item's own color and icon, as its list row shows them: the icon
  // takes the color, and a background look also tints the row under its hover.
  const { row, icon: ink, iconPaths } = useEntryLook(entry);
  const icon = iconPaths
    ? <PathGlyph paths={iconPaths} size={14} className={color} style={ink} />
    : <Glyph aria-hidden="true" className={color} style={ink} />;
  const title = entry.title || t('common:state.untitled');
  const when = entryWhen(entry, day, t);
  const start = entry.time && !entry.span ? timeLabel(day, entry.time) : when;
  const spaceLabel = entry.space === null ? '' : spaceName(entry.space);
  const showSpace = mixed && entry.space !== null;
  const marks = entry.alerted || entry.repeating || showSpace ? (
    <span className={`shrink-0 inline-flex items-center gap-1.5 ${size === 'agenda' ? 'text-pn-muted' : 'text-accent'}`}>
      {entry.alerted && <BellSimple aria-hidden="true" />}
      {entry.repeating && <Repeat aria-hidden="true" />}
      {showSpace && entry.space !== null && <SpaceGlyph space={entry.space} size={13} />}
    </span>
  ) : null;
  return (
    <button
      ref={rowRef}
      type="button"
      onClick={(e) => onOpen(entry, e)}
      onContextMenu={onMenu && !entry.feed ? (e) => onMenu(e, entry) : undefined}
      onKeyDown={onKeyDown}
      aria-label={[title, when, spaceLabel, entry.feed].filter(Boolean).join(', ')}
      aria-pressed={select ? select.selected : undefined}
      {...dragProps}
      style={select?.selected ? undefined : row}
      className={`relative shrink-0 flex w-full rounded-md px-2 text-pn outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
        select?.selected ? itemStateClass({ selectionMode: true, selected: true, open: false, contextTarget: false }, 'row') : 'hover:bg-pn/5 focus-visible:bg-pn/5'
      } ${select ? 'ps-10' : ''} ${
        size === 'agenda' ? 'items-stretch gap-2.5 py-2 text-body' : '@container/row items-center gap-2 py-1.5 text-compact'
      }`}
    >
      {select && <SelectBox selected={select.selected} onToggle={select.onToggle} layout="row" />}
      {size === 'agenda' ? (
        // The agenda reads like a timetable: the start time (and the end
        // under it) in a column of its own, a bar in the type's color, then
        // the icon, the title and its marks on one line. Only a multi-day
        // item adds a line, "day 2 of 3", under the title text. Below 270 px
        // of agenda (a narrow pane, window or sidebar beside it) the time
        // column would leave the title no room, so the title takes the line
        // and the time and the marks move to a small line under it.
        <>
          <span className="hidden @min-[270px]/agenda:flex w-[4.25rem] shrink-0 flex-col text-start tabular-nums leading-5">
            {/* A time stays on one line. "All day" wraps instead: Tutto il giorno
                and Toute la journée are wider than the column, and the column
                keeps one width so the color bars line up row after row. */}
            {(() => {
              const spanTime = spanBoundaryTime(entry, day);
              const primaryTime = entry.time && !entry.span ? timeLabel(day, entry.time) : spanTime;
              return (
                <>
                  <span className={`text-compact ${primaryTime ? 'whitespace-nowrap font-medium text-pn' : 'break-words text-pn-muted'}`}>
                    {primaryTime ?? t('calendar.allDay')}
                  </span>
                  {entry.time && entry.timeEnd && !entry.span && (
                    <span className="text-small text-pn-muted whitespace-nowrap">{timeLabel(day, entry.timeEnd)}</span>
                  )}
                </>
              );
            })()}
          </span>
          <span aria-hidden="true" className={`w-[3px] shrink-0 rounded-full bg-current opacity-80 ${color}`} />
          <span className="min-w-0 flex-1 flex flex-col text-start leading-5">
            <span className="flex items-start gap-1.5 min-w-0">
              <span data-slot="icon" className="shrink-0 inline-flex mt-[3px]">
                {icon}
              </span>
              <span data-slot="title" dir="auto" className="min-w-0 line-clamp-2 break-words font-medium">{title}</span>
              {marks && <span className="hidden @min-[270px]/agenda:inline-flex ms-0.5 mt-[3px]">{marks}</span>}
            </span>
            {(entry.span || entry.time || marks) && (
              // The time keeps its line whole; the marks wrap under it when both do not fit.
              <span className={`ps-5 items-center flex-wrap gap-x-2 min-w-0 text-small text-pn-muted ${entry.span ? 'flex' : 'flex @min-[270px]/agenda:hidden'}`}>
                {(entry.span || entry.time) && (
                  <span className={`tabular-nums whitespace-nowrap max-w-full truncate ${entry.span ? '' : '@min-[270px]/agenda:hidden'}`}>{when}</span>
                )}
                {marks && <span className="inline-flex shrink-0 @min-[270px]/agenda:hidden">{marks}</span>}
              </span>
            )}
          </span>
        </>
      ) : (
        <>
          <span data-slot="icon" className="shrink-0 inline-flex">
            {icon}
          </span>
          <span data-slot="title" dir="auto" className="min-w-0 truncate text-start">{title}</span>
          <span className="ms-auto shrink-0 flex items-center gap-1.5 text-pn-muted">
            {/* A narrow row keeps the start time only, so the title is not
                the first thing to give way. */}
            {when && start !== when ? (
              <>
                <span className="hidden @min-[300px]/row:inline text-small tabular-nums whitespace-nowrap">{when}</span>
                <span className="@min-[300px]/row:hidden text-small tabular-nums whitespace-nowrap">{start}</span>
              </>
            ) : when && <span className="text-small tabular-nums whitespace-nowrap">{when}</span>}
            {marks}
          </span>
        </>
      )}
    </button>
  );
}

/**
 * A day's items, unfolded under the grid: one `CalendarItemRow` per item, the
 * open space first, the first row focused. A long day scrolls inside its own
 * band, so the card never pushes the list away. Up and Down move, Enter opens,
 * Escape folds it back.
 * Spec: docs/internal/specs/note-date.md (section 4), docs/internal/specs/spaces.md (section 9)
 */
export function DayChooser({ day, entries, onOpen, onFold, bare = false, inline = false }: { day: string; entries: DayIndex; onOpen: (entry: DayEntry) => void; onFold: () => void; bare?: boolean; inline?: boolean }) {
  const { t } = useTranslation(['shell', 'common']);
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    rows.current[0]?.focus();
  }, [day]);
  // In the card the list is part of the page, so a pane drag leaves it open;
  // in a popover it closes with the popover.
  useEscapeToClose(onFold, true, inline);
  const found = entries.entriesOf(day);
  // A day that mixes the spaces marks each row with its space's icon.
  const mixed = new Set(found.map((e) => e.space)).size > 1;
  function onKeyDown(e: React.KeyboardEvent, i: number) {
    const next = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : null;
    if (next === null) return;
    e.preventDefault();
    rows.current[(next + found.length) % found.length]?.focus();
  }
  return (
    <div role="group" aria-label={t('backfillPopover.chooseEntry', { date: formatInstant(dayAtNoon(day), 'date') })} className={`${bare ? '' : 'mt-2 pt-2 border-t border-divider'} flex flex-col gap-0.5 max-h-60 overflow-y-auto overscroll-contain`}>
      {found.map((entry, i) => (
        <CalendarItemRow
          key={`${entry.id}|${entry.occurrence ?? ''}${entry.taskLine !== undefined ? `|t${entry.taskLine}` : ''}`}
          entry={entry}
          day={day}
          mixed={mixed}
          rowRef={(el) => { rows.current[i] = el; }}
          onKeyDown={(e) => onKeyDown(e, i)}
          onOpen={onOpen}
        />
      ))}
    </div>
  );
}

const SIZE_KEY = 'privacynotes.journalCalendar';
/** A device-local switch, on by default: its key holds '0' while it is off. */
function deviceSwitch(key: string): [() => boolean, (on: boolean) => void, () => boolean] {
  const listeners = new Set<() => void>();
  const read = (): boolean => {
    try {
      return localStorage.getItem(key) !== '0';
    } catch {
      return true;
    }
  };
  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => { listeners.delete(l); };
  };
  const set = (on: boolean): void => {
    try {
      if (on) localStorage.removeItem(key);
      else localStorage.setItem(key, '0');
    } catch {
      // Storage refused (a private window): the switch keeps its default.
    }
    listeners.forEach((l) => l());
  };
  return [() => useSyncExternalStore(subscribe, read), set, read];
}

/** Whether the calendar heads the Journals, Notes, Tasks and All lists. On by
 *  default, device-local, switched in the list options (Show calendar). */
export const [useJournalCalendarShown, setJournalCalendarShown, getJournalCalendarShown] = deviceSwitch('privacynotes.journalCalendarShown');

/** Whether the Journals calendar shows moods instead of dots. Off by default,
 *  device-local like the calendar switch above it; nothing turns it on by
 *  itself. The key holds '1' while it is on. Spec: docs/internal/issues/0439.md (Spec) */
const moodLook = (() => {
  const key = 'privacynotes.journalCalendarMood';
  const listeners = new Set<() => void>();
  const read = (): boolean => {
    try {
      return localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  };
  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => { listeners.delete(l); };
  };
  const set = (on: boolean): void => {
    try {
      if (on) localStorage.setItem(key, '1');
      else localStorage.removeItem(key);
    } catch {
      // Storage refused (a private window): the switch keeps its default.
    }
    listeners.forEach((l) => l());
  };
  return { use: () => useSyncExternalStore(subscribe, read), set, read };
})();
export const useJournalCalendarMood = moodLook.use;
export const setJournalCalendarMood = moodLook.set;
export const getJournalCalendarMood = moodLook.read;

/** Week or month, as this device last chose. Every screen starts on the
 *  week, so the list keeps its room. Device-local, like the screen it is about. */
function readSize(): 1 | 6 {
  try {
    if (localStorage.getItem(SIZE_KEY) === 'month') return 6;
  } catch {
    // Storage refused (a private window): the week.
  }
  return 1;
}

/** Whether the month fits beside an open check-in card in the same grid row.
 *  The room is the card's own content height, not the row's, so the
 *  calendar's own height and span never feed back into the answer. On Home
 *  (`boxed`) the layout sets the tile's height, so the room is the tile
 *  itself. The month's height is the week's content plus five more rows,
 *  until the month has been shown once and its real height is known. */
function useRoomForMonth(on: boolean, boxed: boolean): { ref: (el: HTMLLIElement | null) => void; fits: boolean } {
  const [el, setEl] = useState<HTMLLIElement | null>(null);
  const [fits, setFits] = useState(false);
  const monthNeed = useRef(0);
  useEffect(() => {
    const list = el?.parentElement;
    if (!el || !list || !on) { setFits(false); return; }
    const frameOf = (node: HTMLElement) => {
      const cs = getComputedStyle(node);
      return parseFloat(cs.paddingBottom) + parseFloat(cs.borderBottomWidth);
    };
    const measure = () => {
      const content = el.firstElementChild as HTMLElement | null;
      const days = content?.querySelector('[role="group"]');
      if (!content || !days) return;
      const top = el.getBoundingClientRect().top;
      // On Home the content is centred in the tile, so its offset is not the
      // frame: the padding and border are.
      const cs = getComputedStyle(el);
      const frame = boxed
        ? parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth) + frameOf(el)
        : content.getBoundingClientRect().top - top + frameOf(el);
      if (days.children.length > 14) {
        if (boxed && content.hasAttribute('data-fill-box')) {
          const headH = (content.firstElementChild as HTMLElement | null)?.offsetHeight ?? 36;
          const weekdayH = (days.firstElementChild as HTMLElement | null)?.offsetHeight ?? 24;
          const touch = typeof window !== 'undefined' && window.matchMedia?.('(hover: none)').matches;
          monthNeed.current = headH + 4 + weekdayH + 6 * ((touch ? 44 : 40) + 2) + frame;
        } else {
          monthNeed.current = content.offsetHeight + frame;
        }
      } else {
        const row = (days.lastElementChild as HTMLElement | null)?.offsetHeight ?? 0;
        monthNeed.current = Math.max(monthNeed.current, content.offsetHeight + frame + 5 * (row + 2));
      }
      const card = boxed ? null : list.querySelector<HTMLElement>(':scope > [data-checkin-card]');
      const last = card?.lastElementChild;
      const cardTop = card?.getBoundingClientRect().top;
      const room = boxed
        ? el.getBoundingClientRect().height
        : card && last && Math.abs((cardTop ?? 0) - top) < 1
          ? last.getBoundingClientRect().bottom - (cardTop ?? 0) + frameOf(card)
          : 0;
      setFits(room >= monthNeed.current);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const mo = new MutationObserver(measure);
    mo.observe(list, { childList: true, subtree: true });
    return () => { ro.disconnect(); mo.disconnect(); };
  }, [el, on, boxed]);
  return { ref: setEl, fits: on && fits };
}

/**
 * The calendar at the top of the Journals, Notes, Tasks and All lists. In the list it is a flat
 * first row; in the grid it is the first tile, one cell wide, and the month spans
 * two rows. On a phone it is the one way to the calendar, because the footer
 * there has no room for its button.
 * Spec: docs/internal/specs/journal-calendar.md (section 4b)
 */
/** What a card offers beyond its days: the expand button that opens the
 *  Calendar pillar at the card's month, and a list row dropped on a day. */
export type CalendarCardExtras = {
  onExpand?: (month: string) => void;
  drop?: { accepts: (e: React.DragEvent) => boolean; onDrop: (day: string, e: React.DragEvent) => void };
  /** The synced `calendar.weekNumbers`. */
  weekNumbers?: boolean;
};

export function JournalCalendarCard({ grid, home = false, onExpand, drop, weekNumbers, moodOf, dayWellness, marks, style, className, controls, reorderId, ...handlers }: DayHandlers & CalendarCardExtras & {
  grid: boolean;
  /** On Home: the layout sets the tile's box, and the month shows when it fits there. */
  home?: boolean;
  moodOf?: (day: string) => number | 'written' | 'tracked' | undefined;
  /** Optional check-in/health summary shown in the unfolded day panel. */
  dayWellness?: (day: string) => DayWellnessInfo | null;
  /** The dots in place of the day's items: the days of the tracker in focus
   *  in Journals, each in the tone of its value. The day panel keeps every item. */
  marks?: ComponentProps<typeof MonthGrid>['marked'];
  /** Home's placement of the tile in its grid. */
  style?: CSSProperties;
  /** Home's state of the tile: the fade while it is dragged, the ring while it is resized. */
  className?: string;
  /** Home's arranging tools (the grip tab, the resize corner), drawn in the tile. */
  controls?: ReactNode;
  /** Home's id for the tile, which its reorder finds by. */
  reorderId?: string;
}) {
  const { t } = useTranslation('shell');
  const [weeks, setWeeks] = useState<1 | 6>(readSize);
  const [choosing, setChoosing] = useState<string | null>(null);
  const today = useToday();
  const [month, setMonth] = useState(today);
  // A card left on today moves on with it at midnight and when the app comes
  // back, as the Calendar pillar does (`useCalendarPillar`), so the week
  // shown holds the ringed day. A week the person went to stays, and an
  // unfolded day holds the card until it folds.
  const [monthToday, setMonthToday] = useState(today);
  if (monthToday !== today && !choosing) {
    setMonthToday(today);
    if (month === monthToday) setMonth(today);
  }
  // Beside an open check-in card the month shows without a click, in one
  // row; a click on the title folds it to the week until the card closes.
  // Elsewhere the month is a choice that spans two rows.
  const roomy = useRoomForMonth(grid, home);
  const [keepWeek, setKeepWeek] = useState(false);
  useEffect(() => { if (!roomy.fits) setKeepWeek(false); }, [roomy.fits]);
  const shown = roomy.fits ? (keepWeek ? 1 : 6) : weeks;
  function pick(day: string) {
    setChoosing(day === choosing ? null : day);
  }
  function toggle() {
    if (roomy.fits) {
      setKeepWeek((k) => !k);
      return;
    }
    const next = weeks === 6 ? 1 : 6;
    setWeeks(next);
    try {
      localStorage.setItem(SIZE_KEY, next === 6 ? 'month' : 'week');
    } catch {
      // Storage refused: the choice holds for this page only.
    }
  }
  // The grid gets the entry tiles' card; the list gets a flat full-width band
  // in the card's background, with the rows' padding and a divider.
  return (
    <li
      ref={roomy.ref}
      style={style}
      data-reorder-id={reorderId}
      className={
        grid
          ? `pn-grid-cal rounded-xl border border-divider bg-surface-2 ${home ? 'relative flex flex-col p-3' : `p-2 ${weeks === 6 && !roomy.fits ? 'row-span-2' : ''}`} ${className ?? ''}`
          : 'px-4 pt-1 pb-1.5 md:pt-2 md:pb-3 bg-surface-2 border-b border-divider'
      }
    >
      <MonthGrid
        marked={marks ?? handlers.entries}
        selected={choosing ?? undefined}
        onPick={pick}
        wide
        fill={home && shown === 6 && !choosing}
        weeks={shown}
        onToggleWeeks={toggle}
        focus={month}
        onFocusChange={setMonth}
        drop={drop}
        weekNumbers={weekNumbers}
        moodOf={moodOf}
        wheelStep={false}
        headerEnd={onExpand && (
          <HoverLabel label={t('calendar.open')} position="below-end">
            <button
              type="button"
              onClick={() => onExpand(month)}
              aria-label={t('calendar.open')}
              className="inline-flex items-center justify-center w-8 h-8 [@media(hover:none)]:w-10 [@media(hover:none)]:h-10 rounded-md text-accent hover:bg-pn/5 transition"
            >
              <ArrowsOutSimple aria-hidden="true" />
            </button>
          </HoverLabel>
        )}
      />
      {choosing && (
        <DayPanel inline day={choosing} handlers={handlers} wellness={dayWellness?.(choosing)} onDone={() => setChoosing(null)} onFold={() => setChoosing(null)} />
      )}
      {controls}
    </li>
  );
}

export function JournalCalendarPopover({ entries, onOpen, onPick, onToday, creates, onEvent, onClose, anchorRef, align = 'end', todayRow = true, templateOptions }: Props) {
  const { t } = useTranslation('shell');
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const pos = usePopoverPosition(true, anchorRef, popoverRef, { align });

  useEffect(() => {
    function handler(e: PointerEvent) {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current && popoverRef.current.contains(target)) return;
      if (anchorRef.current && anchorRef.current.contains(target)) return;
      onClose();
    }
    window.addEventListener('pointerdown', handler, true);
    return () => window.removeEventListener('pointerdown', handler, true);
  }, [onClose, anchorRef]);

  useEscapeToClose(onClose);

  const [choosing, setChoosing] = useState<string | null>(null);
  const handlers: DayHandlers = { entries, onOpen, onPick, onToday, creates, onEvent };
  function pick(day: string) {
    setChoosing(day === choosing ? null : day);
  }

  return createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={t('notes:footer.journalCalendar')}
      style={{ top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? 'visible' : 'hidden' }}
      className="fixed z-50 max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)] overflow-y-auto overscroll-contain rounded-md border border-divider bg-surface-2 shadow-lg p-2"
    >
      <div className="w-[264px] max-w-full">
        <MonthGrid wide marked={entries} selected={choosing ?? undefined} onPick={pick} onToday={todayRow ? () => { onToday(); onClose(); } : undefined} />
        {choosing && (
          <DayPanel day={choosing} handlers={handlers} onDone={onClose} onFold={() => setChoosing(null)} />
        )}
        {!choosing && templateOptions && templateOptions.length > 0 && (
          <div className="mt-2 border-t border-divider pt-1.5">
            <SectionEyebrow className="px-2 pb-0.5">{t('notes:templates.title')}</SectionEyebrow>
            {templateOptions.map(({ key, label, icon, onSelect }) => (
              <button
                key={key}
                type="button"
                onClick={() => { onSelect(); onClose(); }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-body text-start text-pn-soft hover:bg-pn/5 transition cursor-pointer"
              >
                <span className="shrink-0 text-accent">{icon}</span>
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** What the footer calendar button opens and creates. */
export type JournalCalendarHandlers = DayHandlers;

/** The calendar button beside the footer stats. It shows and hides with them,
 *  so a phone footer keeps its three fixed places. */
export function JournalCalendarButton(handlers: DayHandlers) {
  const { t } = useTranslation('notes');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement | null>(null);
  return (
    <>
      <HoverLabel label={t('footer.journalCalendar')} position="above" disabled={open}>
        <button
          ref={ref}
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-label={t('footer.journalCalendar')}
          aria-haspopup="dialog"
          aria-expanded={open}
          className={`inline-flex items-center justify-center rounded-md p-1 transition ${TOUCH_TARGET} ${open ? 'text-accent' : 'text-pn-muted hover:text-accent'}`}
        >
          <Calendar />
        </button>
      </HoverLabel>
      {open && <JournalCalendarPopover {...handlers} onClose={() => setOpen(false)} anchorRef={ref} align="center" todayRow={false} />}
    </>
  );
}
