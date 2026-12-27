import { documentScheduleKey } from '../scheduleText';
import { sameTaskRevision, taskRevision } from '../tasks/standaloneProjection';
import { lazy, Suspense, useEffect, useState } from 'react';
import type { TaskPort } from './useStandalone';
import type { ContextMenuAnchorEvent, ContextMenuItem, useContextMenu } from '../ContextMenu';
import { iconOpenInTab, iconSideBySide, PILLAR_GLYPHS, ArrowRight as ArrowRightIcon, Calendar as CalendarIcon, Copy, iconTrash, CalendarX, CalendarPlus, Ruler, iconCheckbox } from '../icons';
import { type DayEntry, entryDayOf, toLocalIso, deriveDisplayTitle } from '../notesViewUtils';
import { isVaultItemType } from '../vaultExpiry';
import { scheduleOf, shiftDay, dayNumber } from '../schedule';
import { firstWeekday } from '../MonthGrid';
import { intlLocale, activeLocale } from '../languages';
import { formatDay } from '../intlFormat';
import { NinjaIcon } from '../ui';
import { startCount } from '../dayCount';
import { extractAllTasks, type TaskItem } from '../tasks';
import { moveTaskReminderToDay, sameTaskSource, setTaskReminderEnd, type TaskReminder } from '../taskReminderSyntax';
import { taskOfEntry, type CalendarMove, type CalendarTask } from '../calendarDrag';
import { useCalendarActions } from './useCalendarActions';
import type { TFunction } from 'i18next';
import type { LocalNote } from '../db';
import type { useSpaceMoves } from './useSpaceMoves';
import type { Authed } from './shellTypes';
import type { useCalendarPillar } from './useCalendarPillar';
import type { PinGatePurpose } from '../ProtectedNoteGate';
import type { useShellState, useSettingsState } from './useShellState';
import type { useSideBySide } from './useSideBySide';
import type { useCalendarItems } from './useCalendarItems';
import type { useTaskActions } from './useTaskActions';

const TaskSchedule = lazy(() => import('../TaskReminderPopover'));
type DatedTask = TaskItem & { reminder: TaskReminder };

/**
 * The right-click menus of a calendar row and of an empty day, and the schedule writes behind them.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useCalendarMenus(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  sidePane: ReturnType<typeof useSideBySide>;
  calendarItems: ReturnType<typeof useCalendarItems>;
  tShell: TFunction<"translation", undefined>;
  openInTab: (ids: string[]) => void;
  tabsShown: boolean;
  liveNotes: LocalNote[];
  ctxMenu: ReturnType<typeof useContextMenu>;
  spacesOn: boolean;
  spaceMove: ReturnType<typeof useSpaceMoves>['spaceMove'];
  auth: Authed;
  handleDuplicate: (id: string) => Promise<void>;
  selectedIds: ReadonlySet<string>;
  toggleSelected: (id: string) => void;
  notesListCollapsed: boolean;
  toggleCalendarAgenda: () => void;
  requestTrash: (ids: string[], ask?: boolean) => void;
  openQuickAdd: (at?: { defaultDay?: string; time?: string; timeEnd?: string; }) => void;
  calendar: ReturnType<typeof useCalendarPillar>;
  isNoteLocked: (n: LocalNote) => boolean;
  patchLocal: (id: string, patch: Partial<LocalNote>, nextUpdatedAt: string, opts?: { edit?: false; }) => void;
  scheduleSync: () => void;
  refresh: () => Promise<LocalNote[]>;
  requestPinGate: (action: () => Promise<void>, purpose: PinGatePurpose) => void;
  /** The Tasks pillar's writes, which a dated checkbox's move, end day, tick and Remove date go through. */
  taskPort: TaskPort;
  taskActions: Pick<ReturnType<typeof useTaskActions>, 'handleRescheduleTasksToDay' | 'handleSetTaskReminder' | 'handleToggleTask'>;
}) {
  const {
    shell, settingsBag, sidePane, calendarItems, tShell, openInTab, tabsShown, liveNotes, ctxMenu, spacesOn, spaceMove, auth,
    handleDuplicate, selectedIds, toggleSelected, notesListCollapsed, toggleCalendarAgenda, requestTrash, openQuickAdd, calendar,
    isNoteLocked, patchLocal, scheduleSync, refresh, requestPinGate, taskActions, taskPort,
  } = args;
  const { selectedId, view, setSelectedId, gateCopy } = shell;
  const { notes, userSettings } = settingsBag;
  const { offersSideBySide, openSideBySide } = sidePane;
  const { openCalendarItem, setNoteDate, openCalendarCreate } = calendarItems;
  // Every schedule write of the calendar: a move, an end day, a Schedule view
  // field, a drop, and the "Change this item?" question of a repeating event.
  // A calendar row is a date, not a document: its right-click menu holds what
  // is done to the date (when, and whether it stays on the calendar), and the
  // document's own verbs stay in its "..." menu and the other lists. Only an
  // event can be deleted from here; a note or a task list leaves the calendar
  // instead, so a right-click in the calendar never trashes a document.
  // Opening is not a change to the document, so the two ways to open an item
  // beside another come first, where the other lists' menus have them.
  const [scheduleAsk, setScheduleAsk] = useState<{ id: string; n: number } | null>(null);
  const calendarOpenRows = (id: string): ContextMenuItem[] => {
    const rows: ContextMenuItem[] = [
      ...(tabsShown ? [{ label: tShell('contextMenu.openInTab'), icon: iconOpenInTab(), onSelect: () => openInTab([id]) }] : []),
      ...(offersSideBySide(id) ? [{ label: tShell('contextMenu.openSideBySide'), icon: iconSideBySide(), onSelect: () => openSideBySide(id) }] : []),
    ];
    return rows.length ? [...rows, { type: 'separator' }] : [];
  };
  // The quick moves of a calendar row: today, tomorrow and next week, less
  // the day the item is already on. Next week starts on the first day of the
  // week this language counts from.
  const moveRows = (on: string, moveTo: (day: string) => void): ContextMenuItem[] => {
    const today = toLocalIso(new Date());
    const tomorrow = shiftDay(today, 1);
    const weekday = new Date(`${today}T12:00:00`).getDay();
    const nextWeek = shiftDay(today, ((firstWeekday(intlLocale()) - weekday + 7) % 7) || 7);
    return [
      { key: 'today', day: today, label: tShell('calendar.moveToToday') },
      { key: 'tomorrow', day: tomorrow, label: tShell('calendar.moveToTomorrow') },
      { key: 'nextWeek', day: nextWeek, label: tShell('calendar.moveToNextWeek') },
    ]
      .filter((m) => m.day !== on)
      .map((m) => ({ label: m.label, icon: <ArrowRightIcon />, onSelect: () => moveTo(m.day) }));
  };
  // A dated checkbox (#1235) is one line of its note: a move rewrites that
  // line's `:remind[...]` day alone, through the Tasks pillar's writes, which
  // refuse a read-only or PIN-guarded note and a line that no longer holds
  // the text the calendar drew. A repeating one shows only its next due day,
  // so that day moves and the rule runs on from there.
  const openTaskOf = (id: string, ref: CalendarTask): DatedTask | null => {
    const n = liveNotes.find((x) => x.id === id);
    if (!n || isNoteLocked(n) || settingsBag.shutViews?.has('tasks') ||
        (n.type === 'taskItem' ? !ref.revision || ref.revision !== taskRevision(n) : !!ref.revision)) return null;
    const task = extractAllTasks([n]).find(t => t.lineIdx === ref.line && t.text === ref.text && sameTaskSource(t.source, ref.source));
    return task && !task.checked && task.reminder ? { ...task, reminder: task.reminder } : null;
  };
  const [proposed, propose] = useState<{ owner: LocalNote; task: DatedTask; next: TaskReminder | null }>();
  function review(task: DatedTask, next: TaskReminder | null) {
    if (!task.standalone || !(task.reminder.time || (!next && (task.reminder.start || task.reminder.repeat)))) return false;
    const owner = liveNotes.find(n => n.id === task.noteId);
    if (owner && taskPort.writable && !owner.locked) propose({ owner, task, next });
    return true;
  }
  const live = proposed && liveNotes.find(n => n.id === proposed.owner.id);
  const eligible = proposed && live && taskPort.writable && !isNoteLocked(live) && !live.locked &&
    sameTaskRevision(proposed.owner, live);
  useEffect(() => { if (proposed && !eligible) propose(undefined); }, [proposed, eligible]);
  const taskSchedule = proposed && eligible && (
    <Suspense fallback={null}>
      <TaskSchedule open singleSave calendarTask={{ title: proposed.owner.title, previous: proposed.task.reminder }}
        current={proposed.next} alertsUnlocked={!!taskPort.scope.access()?.paid} showPro={taskPort.showPro}
        onClose={() => propose(undefined)} onUpgrade={taskPort.upgrade}
        onSave={next => void taskActions.handleSetTaskReminder(proposed.task, next)} />
    </Suspense>
  );
  function resizeOrClear(task: DatedTask, next: TaskReminder | null) {
    if (!review(task, next)) void taskActions.handleSetTaskReminder(task, next);
  }
  const moveTask = (task: DatedTask, day: string) => {
    if (day === task.reminder.day) return;
    if (task.standalone && review(task, moveTaskReminderToDay(task.reminder, day, null))) return;
    void taskActions.handleRescheduleTasksToDay([task], day, { anyDay: true, today: toLocalIso(new Date()) });
  };
  /** A chip, a bar or an agenda row dropped on a day. */
  const calendarMove = (m: CalendarMove) => {
    if (!m.task) {
      void calendarActions.edit(m.id, m.occurrence, { shiftDays: m.days, ...(m.time ? { time: m.time } : {}) });
      return;
    }
    const task = openTaskOf(m.id, m.task);
    // A dated checkbox moves by days only: a drop on an hour sets no alert time.
    if (task) moveTask(task, shiftDay(task.reminder.day, m.days));
  };
  /** A bar's end grip dropped on a day: the end (a task's due day) moves, the start stays. */
  const calendarResize = (id: string, occurrence: string | undefined, end: string, ref?: CalendarTask) => {
    if (!ref) {
      void calendarActions.edit(id, occurrence, { end });
      return;
    }
    const task = openTaskOf(id, ref);
    if (!task) return;
    const next = setTaskReminderEnd(task.reminder, end);
    if (next.day !== task.reminder.day || next.start !== task.reminder.start) resizeOrClear(task, next);
  };
  const calendarTaskMenu = (e: ContextMenuAnchorEvent, n: LocalNote, ref: CalendarTask) => {
    const task = openTaskOf(n.id, ref);
    if (!task) return;
    // A read-only note takes no task edit, so its checkbox only opens.
    const edits: ContextMenuItem[] = n.locked === 1 ? [] : [
      ...moveRows(task.reminder.day, (day) => moveTask(task, day)),
      { type: 'separator' },
      { label: tShell('tasksList.markComplete'), icon: iconCheckbox(), onSelect: () => void taskActions.handleToggleTask(task, true) },
      { label: tShell('taskReminder.remove'), icon: <CalendarX />, onSelect: () => resizeOrClear(task, null) },
    ];
    const open = calendarOpenRows(n.id);
    ctxMenu.open(e, edits.length ? [...open, ...edits] : open.slice(0, -1), false, e.clear);
  };
  const calendarItemMenu = (e: ContextMenuAnchorEvent, entry: DayEntry) => {
    const n = liveNotes.find((x) => x.id === entry.id);
    if (!n) return;
    const task = taskOfEntry(entry);
    if (task) {
      calendarTaskMenu(e, n, task);
      return;
    }
    // A birthday's date lives on the contact card.
    if (n.type === 'contact') {
      ctxMenu.open(e, [...calendarOpenRows(n.id), { label: tShell('calendar.openContact'), icon: <PILLAR_GLYPHS.contacts size={14} />, onSelect: () => openCalendarItem(n.id) }]);
      return;
    }
    // A vault item's expiration date lives on the vault item.
    if (isVaultItemType(n.type)) {
      ctxMenu.open(e, [...calendarOpenRows(n.id), { label: tShell('calendar.openVaultItem'), icon: <PILLAR_GLYPHS.vault size={14} />, onSelect: () => openCalendarItem(n.id) }]);
      return;
    }
    const occurrence = entry.repeating ? entry.occurrence : undefined;
    const anchor = occurrence ?? entry.span?.start ?? scheduleOf(n.trackers as Record<string, unknown> | undefined, n.type, n.type === 'journal' ? entryDayOf(n) : undefined)?.day;
    if (!anchor) return;
    // A repeating event asks which occurrences move.
    const moves = moveRows(anchor, (day) => void calendarActions.edit(n.id, occurrence ?? null, { shiftDays: dayNumber(day) - dayNumber(anchor) }));
    const items: ContextMenuItem[] = [
      ...(occurrence ? [{ type: 'header' as const, label: formatDay(occurrence, 'weekdayDate') }] : []),
      ...calendarOpenRows(n.id),
      {
        label: tShell(documentScheduleKey(n.type)),
        icon: <CalendarIcon />,
        onSelect: () => {
          openCalendarItem(n.id, occurrence ?? entry.span?.start);
          setScheduleAsk({ id: n.id, n: Date.now() });
        },
      },
      ...moves,
    ];
    // The calendar can show items from any space, so an item can change
    // space from here.
    if (spacesOn && entry.space) {
      const move = spaceMove?.([entry.id]);
      if (move) {
        items.push({ type: 'separator' }, { label: move.label, icon: move.icon, ...(auth.isPro ? {} : { pro: true }), onSelect: () => move.run([entry.id]) });
      }
    }
    if (n.type === 'event') {
      items.push(
        { type: 'separator' },
        {
          label: tShell(selectedIds.has(n.id) ? 'contextMenu.deselect' : 'contextMenu.select'),
          icon: iconCheckbox(),
          onSelect: () => {
            if (notesListCollapsed) toggleCalendarAgenda();
            toggleSelected(n.id);
          },
        },
        { label: tShell('contextMenu.duplicate'), icon: <Copy />, onSelect: () => void handleDuplicate(n.id) },
        { type: 'separator' },
        {
          label: tShell('calendar.deleteEvent'),
          icon: iconTrash(),
          destructive: true,
          // A repeating event asks: this occurrence, this and following, or all.
          onSelect: () => {
            if (!(occurrence && calendarActions.deleteOccurrence(n.id, occurrence, () => requestTrash([n.id])))) requestTrash([n.id]);
          },
        },
      );
    } else if (n.type === 'note' || n.type === 'task') {
      items.push(
        { type: 'separator' },
        { label: tShell('noteOptionsMenu.removeFromCalendar'), icon: <CalendarX />, onSelect: () => void setNoteDate(n.id, null) },
      );
    }
    ctxMenu.open(e, items);
  };
  /** A right-click on a day's empty space: make something there, or look at it. */
  const calendarDayMenu = (e: React.MouseEvent, day: string) => {
    ctxMenu.open(e, [
      { type: 'header', label: formatDay(day, 'weekdayDate') },
      { label: tShell('calendar.newOnDay'), icon: <CalendarPlus />, onSelect: () => openCalendarCreate(day) },
      { label: tShell('calendar.quickAddNinja'), icon: <NinjaIcon size={16} />, onSelect: () => openQuickAdd({ defaultDay: day }) },
      { label: tShell('calendar.showDay'), icon: <CalendarIcon />, onSelect: () => { calendar.setFocus(day); calendar.setMode('day'); } },
      // The day counter from this day, the next click or a typed count to the other (#815).
      { label: tShell('calendar.countFrom'), icon: <Ruler />, onSelect: () => calendar.setCount(startCount(day)) },
    ]);
  };
  const calendarActions = useCalendarActions({
    notes,
    isNoteLocked,
    titles: () => ({
      format: userSettings.journalTitleFormat,
      suffix: userSettings.journalTitleSuffix,
      locale: activeLocale(),
      pattern: userSettings.journalTitlePattern,
    }),
    patchLocal,
    scheduleSync,
    refresh,
    displayTitle: (n) => deriveDisplayTitle(n, isNoteLocked(n)),
    // The open item was the series at the occurrence that moved into the copy:
    // the copy is what the person was looking at, so it opens in its place.
    onSplit: (fromId, copyId) => {
      if (selectedId !== fromId) return;
      if (view === 'calendar') calendar.openItem(copyId);
      else setSelectedId(copyId);
    },
    gateCopy,
    requestPinGate,
  });
  return { taskSchedule, scheduleAsk, calendarItemMenu, calendarDayMenu, calendarActions, calendarMove, calendarResize };
}
