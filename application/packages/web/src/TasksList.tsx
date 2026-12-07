import { Badge, EmptyState, KindChips, SETTINGS_EYEBROW, Switch, TaskCheckbox, type KindChip } from './ui';
import { MAC_DRAG_PROPS } from './macTitlebar';
import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { itemGridClass, useContextTarget, useItemList } from './itemList';
import type { LocalNote } from './db';
import { setPillarPrefs, type ListPrefs, type ListPrefsStore } from './listPrefs';
import type { UserSettings } from './userSettings';
import { selectTaskNotes, type TaskItem } from './tasks';
import { noteLinkDisplayText } from './noteLinks';
import { ItemCounts } from './listItem';
import { moveTaskReminderToDay, type TaskReminder } from './taskReminderSyntax';
import {
  formatTaskAlertLabel,
  formatTaskDateRangeLabel,
  formatTaskReminderLabel,
  formatTaskRepeatLabel,
  isTaskReminderOverdue,
  taskDoneDayLabel,
  taskDoneFullLabel,
} from './taskReminderText';
import { taskPriorityLabel, taskPriorityToneClass, type TaskPriority } from './taskPrioritySyntax';
import type { QuickTaskPreview } from './quickTaskLine';
import { quotePart } from './switcherQuery';
const TaskReminderPopover = lazy(() => import('./TaskReminderPopover'));
const TaskPriorityPopover = lazy(() => import('./TaskPriorityPopover'));
import { itemDragSelection } from './NoteRow';
import { WindowedNoteRow as NoteRow, WindowedNoteCard as NoteCard } from './WindowedNoteItem';
import { compareNotes, stripToPlainText, type DayIndex } from './notesViewUtils';
import type { ContextMenuItem } from './ContextMenu';
import { HoverLabel } from './HoverLabel';
import { SelectionToolbar } from './SelectionToolbar';
import { suppressShiftTextSelection } from './useMultiSelect';
import { ListSearchInput } from './ListSearchInput';
import { JournalCalendarCard, useJournalCalendarShown, type CalendarCardExtras } from './JournalCalendar';
import { TodayRow, useTodayOpen } from './TodayRow';
import { toLocalIso } from './intlFormat';
import { ActiveFilterEntry, ActiveSearchEntry, FilteredEmpty, ListFilterChips } from './ListFilterChips';
import { ListPrefsPopover } from './ListPrefsPopover';
import { BellSimple, CalendarBlank, CalendarDot, CalendarDots, CalendarX, CheckCircle, CheckSquare, CheckFat, Flag, NotePencil, Eye, EyeSlash, Plus, PushPin, FunnelSimple, Repeat as RepeatGlyph, PILLAR_GLYPHS, NEW_GLYPHS } from './icons';
import { NewDropdown, type NewMenuOption } from './NewButton';
import { keyText } from './shortcutMatch';
import type { View } from './views';
import { ListNav } from './notesView/ListNav';
import { ImportPromptEntry, importPromptFor, type ImportOffer } from './ImportPrompt';
import { queryMatchesFields } from './textMatch';
import { isImeComposing } from './imeComposing';
import { useListGroups, useToday } from './ListGroupHeader';
import { groupOptionsForView } from './listGroups';
import { PullToSyncBar, usePullToSync } from './pullToSync';
import { useDeferredTaskToggle } from './useDeferredTaskToggle';

export interface TasksListProps {
  /** The view and space this list draws, so a return lands where it was;
   *  null under a search. Spec: docs/internal/specs/keep-my-place.md */
  place?: string | null;
  /** The calendar card, while a task list in the open space has a day.
   *  Spec: docs/internal/specs/note-date.md (section 4) */
  calendar?: ({ entries: DayIndex; onOpen: (id: string, occurrence?: string) => void; onCreate: (isoDate: string) => void; onEvent: (isoDate: string) => void } & CalendarCardExtras) | null;
  allTasks: TaskItem[];
  activeNotes: LocalNote[];
  selectedId: string | null;
  /** Pro folders: active folder filter, rendered as a dismissable chip
   *  under the title row. Null when no folder is selected. */
  activeFolderName: string | null;
  /** Active tag filter - the chip beside the folder one. */
  activeTag: string | null;
  /** Pillar switcher + drawer button, folded into this pane's title row. */
  onSelectView: (next: View) => void;
  /** Passed straight to ListNav; see userSettings.hiddenViews. */
  hiddenViews?: import('./views').View[] | undefined;
  /** The synced import-offer dismissal; see ImportPrompt.tsx. */
  importOffer: ImportOffer;
  onOpenDrawer: () => void;
  onClearFolder: () => void;
  onClearTag: () => void;
  listPrefs: ListPrefs;
  /** Full prefs store + writer, for the sort/view popover. */
  listPrefsStore: ListPrefsStore;
  onListPrefsChange: (next: ListPrefsStore) => void;
  /** Global layout: narrow rows ('list') or full-width tiles ('grid'). */
  viewMode: 'list' | 'grid';
  showDoneTasks: boolean;
  search: string;
  setSearch: (v: string) => void;
  taskDraft: string;
  taskInputRef: React.RefObject<HTMLInputElement | null>;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  mobileTabIndex: number | undefined;
  isNoteLocked: (n: LocalNote) => boolean;
  onSetShowDoneTasks: (updater: boolean | ((v: boolean) => boolean)) => void;
  onSetTaskDraft: (v: string) => void;
  onToggleTask: (task: TaskItem, checked: boolean) => void | Promise<void>;
  onSetTaskReminder?: (task: TaskItem, reminder: TaskReminder | null) => void;
  onRescheduleTasksToDay?: (tasks: readonly TaskItem[], targetDay: string) => void | Promise<number | void>;
  onSetTaskPriority?: (task: TaskItem, priority: TaskPriority | null) => void;
  alertsUnlocked?: boolean;
  showPro?: boolean;
  onUpgradeAlerts?: () => void;
  onOpenTaskSource: (task: TaskItem) => void;
  onOpenNoteLink?: (target: string, sourceNoteId?: string) => void;
  onAddQuickTask: (text: string) => void;
  onNew: () => void;
  /** A new task that starts as a Kanban board. */
  onNewKanban: () => void;
  /** Task-list template options shown in the Tasks New dropdown. */
  templateOptions?: NewMenuOption[];
  /** Open the import modal - the standing import entry at the end of the list. */
  onOpenImport: () => void;
  onSelectNote: (id: string) => void;
  onContextMenu: (e: React.MouseEvent, items: ContextMenuItem[]) => void;
  buildNoteMenu: (n: LocalNote) => ContextMenuItem[];

  // Multi-select
  selectionMode: boolean;
  selectedIds: Set<string>;
  selectionAllStarred: boolean;
  selectionAllArchived: boolean;
  onRowClick: (e: React.MouseEvent, id: string) => void;
  onToggleSelected: (id: string) => void;
  onRangeSelect: (id: string) => void;
  onLongPressStart: (id: string) => void;
  onLongPressEnd: () => void;
  onClearSelection: () => void;
  onSelectAllVisible: () => void;
  onBulkFavorite: () => void;
  onBulkArchive: () => void;
  onBulkTag: () => void;
  onBulkMoveToFolder: () => void;
  foldersUnlocked: boolean;
  onBulkExport: () => void;
  onBulkTrash: () => void;
  /** The selection bar's More menu rows (contextMenus buildSelectionMore). */
  selectionMore?: () => ContextMenuItem[];
}

export default function TasksList({
  place = null,
  allTasks,
  activeNotes,
  selectedId,
  activeFolderName,
  onSelectView,
  hiddenViews,
  importOffer,
  onOpenDrawer,
  onClearFolder,
  onClearTag,
  activeTag,
  listPrefs,
  listPrefsStore,
  onListPrefsChange,
  viewMode,
  showDoneTasks,
  search,
  setSearch,
  taskDraft,
  taskInputRef,
  searchInputRef,
  mobileTabIndex,
  isNoteLocked,
  onSetShowDoneTasks,
  onSetTaskDraft,
  onToggleTask,
  onSetTaskReminder,
  onRescheduleTasksToDay,
  onSetTaskPriority,
  alertsUnlocked = true,
  showPro = false,
  onUpgradeAlerts,
  onOpenTaskSource,
  onOpenNoteLink,
  onAddQuickTask,
  onNew,
  onNewKanban,
  templateOptions,
  onOpenImport,
  onSelectNote,
  onContextMenu,
  buildNoteMenu,
  selectionMode,
  selectedIds,
  selectionAllStarred,
  selectionAllArchived,
  onRowClick,
  onToggleSelected,
  onRangeSelect,
  onLongPressStart,
  onLongPressEnd,
  onClearSelection,
  onSelectAllVisible,
  onBulkFavorite,
  onBulkArchive,
  onBulkTag,
  onBulkMoveToFolder,
  foldersUnlocked,
  onBulkExport,
  onBulkTrash,
  selectionMore,
  calendar,
}: TasksListProps) {
  // Parent notes by id. The aggregate groups tasks by note, so it orders
  // and badges each group through the note it came from - same pinned
  // -first, then sort-pref rule every other notes surface uses.
  const notesById = useMemo(() => {
    const m = new Map<string, LocalNote>();
    for (const n of activeNotes) m.set(n.id, n);
    return m;
  }, [activeNotes]);

  const isTaskReadOnly = useCallback(
    (task: TaskItem) => notesById.get(task.noteId)?.locked === 1,
    [notesById],
  );
  const {
    isPendingChecked,
    handleToggle: handleDeferredToggle,
    flushPending,
  } = useDeferredTaskToggle(allTasks, onToggleTask, isTaskReadOnly);

  const [reminderPicker, setReminderPicker] = useState<{ task: TaskItem } | null>(null);
  const reminderAnchorRef = useRef<HTMLElement | null>(null);
  const openTaskReminder = useCallback((task: TaskItem, anchor: HTMLElement) => {
    flushPending(task.noteId);
    reminderAnchorRef.current = anchor;
    setReminderPicker({ task });
  }, [flushPending]);
  const [priorityPicker, setPriorityPicker] = useState<{ task: TaskItem } | null>(null);
  const priorityAnchorRef = useRef<HTMLElement | null>(null);
  const openTaskPriority = useCallback((task: TaskItem, anchor: HTMLElement) => {
    flushPending(task.noteId);
    priorityAnchorRef.current = anchor;
    setPriorityPicker({ task });
  }, [flushPending]);
  const handleOpenTaskSource = useCallback((task: TaskItem) => {
    flushPending(task.noteId);
    onOpenTaskSource(task);
  }, [flushPending, onOpenTaskSource]);
  const [priorityFilter, setPriorityFilter] = useState<'all' | '1' | '2' | '3'>('all');
  const [dateFilter, setDateFilter] = useState<'all' | 'pastDue' | 'today' | 'upcoming'>('all');
  const [rescheduling, setRescheduling] = useState(false);
  const todayIso = useToday();
  const taskActions = useRef<TaskActions>({
    onToggleTask: handleDeferredToggle,
    onOpenTaskSource: handleOpenTaskSource,
    onOpenNoteLink,
    onOpenReminder: openTaskReminder,
    onOpenPriority: openTaskPriority,
  });
  useLayoutEffect(() => {
    taskActions.current = {
      onToggleTask: handleDeferredToggle,
      onOpenTaskSource: handleOpenTaskSource,
      onOpenNoteLink,
      onOpenReminder: openTaskReminder,
      onOpenPriority: openTaskPriority,
    };
  }, [handleDeferredToggle, handleOpenTaskSource, onOpenNoteLink, openTaskReminder, openTaskPriority]);
  const { t: tr } = useTranslation('shell');
  const { t } = useTranslation('notes');
  const [showListPrefs, setShowListPrefs] = useState(false);
  const listPrefsButtonRef = useRef<HTMLButtonElement | null>(null);

  /** ID of the note row that was right-clicked - highlighted while context menu is open. */
  const [contextTargetId, setContextTargetId] = useContextTarget();
  const calendarShown = useJournalCalendarShown();
  const calendarCard = calendar && calendarShown && !search.trim() ? (
    <JournalCalendarCard
      grid={viewMode === 'grid'}
      entries={calendar.entries}
      onOpen={calendar.onOpen}
      onPick={calendar.onCreate}
      onToday={() => calendar.onCreate(toLocalIso(new Date()))}
      creates="task"
      onEvent={calendar.onEvent}
      onExpand={calendar.onExpand}
      drop={calendar.drop}
      weekNumbers={calendar.weekNumbers}
    />
  ) : null;
  // The week calendar waits behind the Today row, as in All and Notes, and
  // opens with theirs. Spec: docs/internal/design/ui-patterns.md section 216
  const todayOpen = useTodayOpen();
  const todayRow = (
    <TodayRow
      cards={{ checkIn: false, medication: false, calendar: true, notes: [], isGated: isNoteLocked, medications: [] }}
      open={todayOpen}
      grid={viewMode === 'grid'}
    />
  );

  const visibleTasks = useMemo(
    () => allTasks.filter((t) => {
      const n = notesById.get(t.noteId);
      if (n === undefined || isNoteLocked(n)) return false;
      if (!listPrefs.showLocked && n.locked === 1) return false;
      if (!listPrefs.showProtected && n.pinProtected === 1) return false;
      if (!listPrefs.showNoteTasks && n.type !== 'task') return false;
      return showDoneTasks || !t.checked;
    }),
    [allTasks, notesById, isNoteLocked, listPrefs.showLocked, listPrefs.showProtected, listPrefs.showNoteTasks, showDoneTasks],
  );

  const taskDateBucket = useCallback(
    (t: TaskItem): 'pastDue' | 'today' | 'upcoming' | null => {
      if (!t.reminder) return null;
      if (!t.checked && t.reminder.day < todayIso) return 'pastDue';
      const activeFrom = t.reminder.start && t.reminder.start < t.reminder.day ? t.reminder.start : t.reminder.day;
      if (activeFrom <= todayIso && t.reminder.day >= todayIso) return 'today';
      if (activeFrom > todayIso) return 'upcoming';
      return null;
    },
    [todayIso],
  );

  const filterCounts = useMemo(() => {
    let pastDue = 0;
    let today = 0;
    let upcoming = 0;
    let p1 = 0;
    let p2 = 0;
    let p3 = 0;
    for (const t of visibleTasks) {
      const bucket = taskDateBucket(t);
      if (bucket === 'pastDue') pastDue++;
      else if (bucket === 'today') today++;
      else if (bucket === 'upcoming') upcoming++;
      if (t.priority === 1) p1++;
      else if (t.priority === 2) p2++;
      else if (t.priority === 3) p3++;
    }
    return { pastDue, today, upcoming, p1, p2, p3 };
  }, [visibleTasks, taskDateBucket]);

  const hasAnyPriority = filterCounts.p1 > 0 || filterCounts.p2 > 0 || filterCounts.p3 > 0;
  const activePriorityFilter = hasAnyPriority ? priorityFilter : 'all';

  const hasAnyDate = filterCounts.pastDue > 0 || filterCounts.today > 0 || filterCounts.upcoming > 0;
  const activeDateFilter = hasAnyDate ? dateFilter : 'all';

  const dateKindChips = useMemo((): KindChip<'all' | 'pastDue' | 'today' | 'upcoming'>[] => [
    { key: 'all', label: tr('filesList.filterAll'), Icon: null },
    { key: 'pastDue', label: tr('taskReminder.filterPastDue'), Icon: CalendarX, iconClass: 'text-danger', count: filterCounts.pastDue },
    { key: 'today', label: tr('backfillPopover.today'), Icon: CalendarDot, count: filterCounts.today },
    { key: 'upcoming', label: tr('taskReminder.filterUpcoming'), Icon: CalendarDots, count: filterCounts.upcoming },
  ], [filterCounts.pastDue, filterCounts.today, filterCounts.upcoming, tr]);

  const priorityKindChips = useMemo((): KindChip<'all' | '1' | '2' | '3'>[] => [
    { key: 'all', label: tr('filesList.filterAll'), Icon: null },
    { key: '1', label: tr('taskPriority.level.1'), Icon: Flag, iconClass: 'text-danger', count: filterCounts.p1 },
    { key: '2', label: tr('taskPriority.level.2'), Icon: Flag, iconClass: 'text-warning', count: filterCounts.p2 },
    { key: '3', label: tr('taskPriority.level.3'), Icon: Flag, iconClass: 'text-accent', count: filterCounts.p3 },
  ], [filterCounts.p1, filterCounts.p2, filterCounts.p3, tr]);

  // Live preview of priority / reminder tokens typed in the quick-add task box.
  // Loaded lazily on first keystroke so `quickAdd.ts` stays off the boot path.
  const [quickTaskMod, setQuickTaskMod] = useState<typeof import('./quickTaskLine') | null>(null);
  useEffect(() => {
    if (!taskDraft.trim() || quickTaskMod) return;
    let alive = true;
    void import('./quickTaskLine').then((m) => { if (alive) setQuickTaskMod(m); });
    return () => { alive = false; };
  }, [taskDraft, quickTaskMod]);
  const quickTaskPreview: QuickTaskPreview | null = useMemo(
    () => (quickTaskMod && taskDraft.trim() ? quickTaskMod.previewQuickTaskInput(taskDraft, alertsUnlocked) : null),
    [quickTaskMod, taskDraft, alertsUnlocked],
  );

  const matchesDateFilter = useCallback(
    (t: TaskItem, df: 'all' | 'pastDue' | 'today' | 'upcoming') => df === 'all' || taskDateBucket(t) === df,
    [taskDateBucket],
  );
  const matchesPriorityFilter = (t: TaskItem, pf: 'all' | '1' | '2' | '3') =>
    pf === 'all' || String(t.priority ?? '') === pf;

  // Smart switch: allow combining Date + Priority when tasks match both, and
  // auto-reset the other filter to All when a click would produce zero matches.
  const handleDateFilterChange = useCallback((next: 'all' | 'pastDue' | 'today' | 'upcoming') => {
    setDateFilter(next);
    if (next !== 'all' && activePriorityFilter !== 'all') {
      const hasMatch = visibleTasks.some((t) => matchesDateFilter(t, next) && matchesPriorityFilter(t, activePriorityFilter));
      if (!hasMatch) setPriorityFilter('all');
    }
  }, [activePriorityFilter, visibleTasks, matchesDateFilter]);

  const handlePriorityFilterChange = useCallback((next: 'all' | '1' | '2' | '3') => {
    setPriorityFilter(next);
    if (next !== 'all' && activeDateFilter !== 'all') {
      const hasMatch = visibleTasks.some((t) => matchesDateFilter(t, activeDateFilter) && matchesPriorityFilter(t, next));
      if (!hasMatch) setDateFilter('all');
    }
  }, [activeDateFilter, visibleTasks, matchesDateFilter]);

  // Group tasks by parent note for the Tasks view. The task lines of a note
  // the PIN guards right now are its content, so they stay out of the list
  // entirely; the note's own row, with its title and shield, is where it
  // opens the gate.
  const taskGroups = useMemo(() => {
    const q = search.trim();
    const match = q ? queryMatchesFields(q) : null;
    const groups = new Map<
      string,
      { noteId: string; noteTitle: string; editedAt: string; tasks: TaskItem[] }
    >();
    const dateFiltered = visibleTasks.filter(
      (t) => matchesPriorityFilter(t, activePriorityFilter) && matchesDateFilter(t, activeDateFilter),
    );
    const searchFiltered = match
      ? dateFiltered.filter((t) => match([t.text, t.noteTitle]))
      : dateFiltered;
    for (const t of searchFiltered) {
      const g = groups.get(t.noteId);
      if (g) {
        g.tasks.push(t);
        if (t.editedAt > g.editedAt) g.editedAt = t.editedAt;
      } else {
        groups.set(t.noteId, {
          noteId: t.noteId,
          noteTitle: t.noteTitle,
          editedAt: t.editedAt,
          tasks: [t],
        });
      }
    }
    return [...groups.values()].sort((a, b) => {
      const na = notesById.get(a.noteId);
      const nb = notesById.get(b.noteId);
      if (na && nb) return compareNotes(na, nb, listPrefs);
      return a.editedAt < b.editedAt ? 1 : -1;
    });
  }, [visibleTasks, activePriorityFilter, activeDateFilter, matchesDateFilter, search, notesById, listPrefs]);

  // Notes that belong in the Tasks pillar. Shared with NotesView, which
  // needs the identical list for multi-select - see selectTaskNotes.
  const taskContainingNotes = useMemo(
    () => selectTaskNotes(activeNotes, allTasks, search, listPrefs, isNoteLocked),
    [activeNotes, allTasks, search, listPrefs, isNoteLocked]
  );

  /* The pillar's two kinds of content. A note typed 'task' is a list made in
     here, with the New button or the quick-add bar; everything else is an
     ordinary note that happens to carry a checkbox. The aggregate draws them
     as two bands so a recipe never sits among the to-dos, and the switch above
     drops the second band entirely. The header appears only when both kinds
     are present, because a label that separates needs two things to separate. */
  const ownGroups = taskGroups.filter((g) => notesById.get(g.noteId)?.type === 'task');
  const fromGroups = taskGroups.filter((g) => notesById.get(g.noteId)?.type !== 'task');

  const canReschedule = Boolean(onRescheduleTasksToDay || onSetTaskReminder);
  const visibleOverdueTasks = useMemo(() => {
    if (activeDateFilter !== 'pastDue') return [];
    const out: TaskItem[] = [];
    for (const g of taskGroups) {
      for (const t of g.tasks) out.push(t);
    }
    return out;
  }, [activeDateFilter, taskGroups]);

  const movableOverdueTasks = useMemo(
    () => (canReschedule ? visibleOverdueTasks.filter((t) => !isTaskReadOnly(t) && !isPendingChecked(t)) : []),
    [canReschedule, visibleOverdueTasks, isTaskReadOnly, isPendingChecked],
  );

  const handleMoveAllToToday = useCallback(async () => {
    if (rescheduling || movableOverdueTasks.length === 0) return;
    flushPending();
    const batch = movableOverdueTasks;
    const allVisibleMovable = batch.length === visibleOverdueTasks.length;
    setRescheduling(true);
    try {
      let moved = 0;
      if (onRescheduleTasksToDay) {
        const res = await onRescheduleTasksToDay(batch, todayIso);
        moved = typeof res === 'number' ? res : batch.length;
      } else if (onSetTaskReminder) {
        for (const task of batch) {
          if (!task.reminder) continue;
          await onSetTaskReminder(task, moveTaskReminderToDay(task.reminder, todayIso));
          moved++;
        }
      }
      if (moved > 0 && allVisibleMovable) {
        setDateFilter('today');
      }
    } finally {
      setRescheduling(false);
    }
  }, [rescheduling, movableOverdueTasks, visibleOverdueTasks.length, flushPending, onRescheduleTasksToDay, onSetTaskReminder, todayIso]);

  /**
   * Takes the place of every "nothing here" message below when the pane is
   * empty ONLY because a filter is on. Null the rest of the time, so each
   * branch keeps its own wording via `?? <fallback>`. A search that found
   * nothing already names its own cause and is left alone.
   */
  const filteredEmpty =
    taskContainingNotes.length === 0 && !search.trim() && (activeFolderName !== null || activeTag !== null) ? (
      <FilteredEmpty
        folderName={activeFolderName}
        tag={activeTag}
        onClearFolder={onClearFolder}
        onClearTag={onClearTag}
      />
    ) : null;

  /** The whole selection as note-links, in list order, for a drag. */
  const dragSelection = () => itemDragSelection(taskContainingNotes.filter((n) => selectedIds.has(n.id)), isNoteLocked);

  const ItemComp = viewMode === 'grid' ? NoteCard : NoteRow;

  /* The standing import entry, shared with the other pillars
     (ImportPrompt.tsx owns the rules). Tasks live inside
     notes, so the count that decides whether the offer has had its chance is
     the notes that hold them, which is exactly what this pane lists. */
  const importPrompt = importPromptFor('tasks', {
    count: taskContainingNotes.length,
    offer: importOffer,
    suppressed:
      selectionMode || search.trim().length > 0 || activeFolderName !== null || activeTag !== null,
  });

  /* The standing "a filter is on" entry, shared with the other scoped pillars
     (ListFilterChips.tsx owns it). `filteredEmpty` above answers the empty
     case; this one answers the quiet one, where the pane still has something
     to show and a short list reads as every task there is. Both counts,
     because the three list shapes draw different things: the note rows in
     list and grid, the per-note groups in aggregated, and both in hybrid. */
  /* "Clear search" is the same entry for the other thing that narrows a list,
     and it appears ONLY when the search found nothing - a search explains
     itself, an empty pane does not. Both counts again, for the same reason.
     The filter entry rides along there, so both causes are named. */
  const nothingShown = taskContainingNotes.length === 0 && taskGroups.length === 0;
  const searchEntry =
    search.trim().length > 0 && nothingShown && !selectionMode ? (
      <ActiveSearchEntry
        search={search}
        onClearSearch={() => setSearch('')}
        variant={viewMode === 'grid' ? 'tile' : 'row'}
      />
    ) : null;
  const filterEntry =
    (activeFolderName !== null || activeTag !== null) && !selectionMode && (searchEntry || !nothingShown) ? (
      <ActiveFilterEntry
        folderName={activeFolderName}
        tag={activeTag}
        onClearFolder={onClearFolder}
        onClearTag={onClearTag}
        variant={viewMode === 'grid' ? 'tile' : 'row'}
      />
    ) : null;
  const importEntry = importPrompt.show ? (
    <ImportPromptEntry
      kind="tasks"
      variant={viewMode === 'grid' ? 'tile' : 'row'}
      onOpen={onOpenImport}
      onDismiss={importPrompt.dismiss}
    />
  ) : null;

  const renderTaskNoteRow = (n: LocalNote) => (
    <ItemComp
      windowed={taskContainingNotes.length > 100}
      key={n.id}
      note={n}
      isOpen={selectedId === n.id && !selectionMode}
      listPrefs={listPrefs}
      isNoteLocked={isNoteLocked(n)}
      onClick={(e) => onRowClick(e, n.id)}
      onContextMenu={(e) => {
        setContextTargetId(n.id);
        onContextMenu(e, buildNoteMenu(n));
      }}
      isContextTarget={contextTargetId === n.id}
      onTouchStart={() => onLongPressStart(n.id)}
      onTouchEnd={onLongPressEnd}
      onTouchMove={onLongPressEnd}
      onTouchCancel={onLongPressEnd}
      selectionMode={selectionMode}
      itemDrag
      dragSelection={dragSelection}
      isMultiSelected={selectedIds.has(n.id)}
      onToggleSelect={(e) => {
        if (e.shiftKey) onRangeSelect(n.id);
        else onToggleSelected(n.id);
      }}
      showTypeIcons
      underPinned={grouping.pinnedGroup}
      sortAwareDate
    />
  );

  /* Group headers (#448) over the notes that hold tasks, in the grid and in
     the list's first band. The "All tasks" section stays grouped by note.
     Spec: docs/internal/specs/list-groups.md */
  const grouping = useListGroups({
    notes: taskContainingNotes,
    listPrefs,
    search,
    scope: 'tasks',
    view: 'tasks',
    selectionMode,
    selectedId,
    isNoteLocked,
    onContextMenu,
  });
  // Both bands arrive in slices, like every other list (useProgressiveReveal):
  // one budget counts the item rows first, then the task lines, so a vault
  // with thousands of checklist lines no longer builds all of them on open.
  // The scroll position across a hide and show of the pane (#186) rides
  // along; a new search or filter starts at the top.
  const showNoteBand = activeDateFilter === 'all' && activePriorityFilter === 'all';
  const noteItemCount = showNoteBand ? (grouping.entries ? grouping.entries.length : taskContainingNotes.length) : 0;
  const taskLineCount = viewMode === 'grid' ? 0 : taskGroups.reduce((sum, g) => sum + g.tasks.length, 0);
  const revealTotal = noteItemCount + taskLineCount;
  const list = useItemList([search, activeFolderName, activeTag, viewMode, activeDateFilter, activePriorityFilter], revealTotal, place);
  const pull = usePullToSync(list.ref, true);
  const reveal = list.reveal;
  const revealedAll = reveal.visible >= revealTotal;
  useEffect(() => {
    if (!selectedId) return;
    reveal.ensure(
      grouping.entries
        ? grouping.entries.findIndex((e) => e.kind === 'note' && e.note.id === selectedId)
        : taskContainingNotes.findIndex((n) => n.id === selectedId),
    );
  }, [grouping.entries, taskContainingNotes, selectedId, reveal]);

  const taskNoteItems = (grid: boolean) =>
    grouping.entries
      ? grouping.entries.slice(0, reveal.visible).map((e) => (e.kind === 'header' ? grouping.header(e, grid) : e.kind === 'note' ? renderTaskNoteRow(e.note) : null))
      : taskContainingNotes.slice(0, reveal.visible).map(renderTaskNoteRow);

  // The task lines the budget still covers after the item rows, handed out
  // group by group in drawing order: the own lists, then the other items.
  let lineBudget = Math.max(0, reveal.visible - noteItemCount);
  const takeLines = (g: { tasks: TaskItem[] }) => {
    const n = Math.min(lineBudget, g.tasks.length);
    lineBudget -= n;
    return n;
  };

  const renderTaskGroup = (g: { noteId: string; noteTitle: string; editedAt: string; tasks: TaskItem[] }, shown: number) => {
        const groupActive = selectedId === g.noteId;
        return (
        <div
          key={g.noteId}
          className={`border-b border-divider/50 ${
            groupActive ? 'bg-accent/10 border-s-2 border-s-accent dark:bg-accent/15' : ''
          }`}
        >
          <HoverLabel label={tr('tasksList.openNote', { title: g.noteTitle })} position="above">
          <button
            onClick={() =>
              void handleOpenTaskSource({
                noteId: g.noteId,
                noteTitle: g.noteTitle,
                lineIdx: g.tasks[0]?.lineIdx ?? 0,
                text: '',
                checked: false,
                editedAt: g.editedAt,
              })
            }
            className={`${SETTINGS_EYEBROW} w-full flex items-center gap-1.5 text-start px-4 pt-3 pb-1 transition ${
              groupActive
                ? '!text-accent dark:!text-accent'
                : '!text-pn-muted hover:!text-accent dark:hover:!text-accent'
            }`}
            aria-label={tr('tasksList.openNote', { title: g.noteTitle })}
          >
            {notesById.get(g.noteId)?.starred === 1 && (
              <PushPin className="shrink-0" aria-hidden="true" />
            )}
            <span className="truncate">{g.noteTitle}</span>
          </button>
          </HoverLabel>
          <ul className="pb-2">
            {g.tasks.slice(0, shown).map((t) => {
              const readOnly = notesById.get(t.noteId)?.locked === 1;
              return (
                <TaskLine
                  key={`${t.noteId}:${t.lineIdx}`}
                  task={t}
                  pendingChecked={isPendingChecked(t)}
                  readOnly={readOnly}
                  editable={!!onSetTaskReminder && !readOnly}
                  priorityEditable={!!onSetTaskPriority && !readOnly}
                  actions={taskActions}
                />
              );
            })}
          </ul>
        </div>
        );
  };

  /* The label between the two bands. Drawn by the list and the aggregate, so
     the hybrid shape inherits it through the aggregate it already renders. */
  const bandHeader = (
    <div className={`${SETTINGS_EYEBROW} px-4 pt-3 pb-1 !text-pn-muted border-t border-divider`}>
      {tr('tasksList.tasksFromOtherItems')}
    </div>
  );

  const completelyEmpty = !search.trim() && activePriorityFilter === 'all' && activeDateFilter === 'all' && allTasks.length === 0 && taskContainingNotes.length === 0;
  const fullEmptyState = (
    <EmptyState
      icon={<PILLAR_GLYPHS.tasks aria-hidden="true" />}
      title={tr('tasksList.emptyTitle')}
    >
      {tr('tasksList.emptyLine')}
    </EmptyState>
  );

  const aggregatedTasksSection = (
    <>
      {taskGroups.length === 0 && (filteredEmpty ?? (completelyEmpty ? fullEmptyState : (
        <EmptyState compact>
          {search.trim() || activePriorityFilter !== 'all'
            ? tr('notes:empty.noMatches')
            : activeDateFilter === 'pastDue'
              ? tr('taskReminder.noTasksPastDue')
              : activeDateFilter === 'today'
                ? tr('taskReminder.noTasksToday')
                : activeDateFilter === 'upcoming'
                  ? tr('taskReminder.noTasksUpcoming')
                  : !listPrefs.showNoteTasks
                    ? tr('tasksList.noTaskListsYet')
                    : showDoneTasks
                      ? tr('tasksList.noTasksYet')
                      : tr('tasksList.noOpenTasks')}
        </EmptyState>
      )))}
      {ownGroups.map((g) => {
        const shown = takeLines(g);
        return shown > 0 && renderTaskGroup(g, shown);
      })}
      {ownGroups.length > 0 && fromGroups.length > 0 && lineBudget > 0 && bandHeader}
      {fromGroups.map((g) => {
        const shown = takeLines(g);
        return shown > 0 && renderTaskGroup(g, shown);
      })}
    </>
  );

  return (
    <>
      {/* Row 1 -- title + count + New button (replaced by SelectionToolbar when selecting) */}
      {selectionMode && selectedIds.size > 0 ? (
        <SelectionToolbar
          mode="normal"
          allStarred={selectionAllStarred}
          allArchived={selectionAllArchived}
          onClear={onClearSelection}
          onFavorite={onBulkFavorite}
          onArchive={onBulkArchive}
          onTag={onBulkTag}
          onMoveToFolder={onBulkMoveToFolder}
          foldersUnlocked={foldersUnlocked}
          onExport={onBulkExport}
          onDelete={onBulkTrash}
          onRestore={() => {}}
          onDeleteForever={() => {}}
          moreItems={selectionMore}
        />
      ) : (
      <div {...MAC_DRAG_PROPS} className="pn-mac-edge-head shrink-0 h-11 md:h-14 px-4 border-b border-divider flex items-center justify-between gap-3">
        <ListNav
          hiddenViews={hiddenViews}
          view="tasks"
          onSelectView={onSelectView}
          onOpenDrawer={onOpenDrawer}
          title={tr('shell:tagsRail.tasks')}
          icon={<PILLAR_GLYPHS.tasks size={26} className="text-accent shrink-0" aria-hidden="true" />}
        />
        <NewDropdown
          label={tr('tasksList.newTaskNote')}
          options={[
            { key: 'task', label: t('newMenu.task'), icon: <NEW_GLYPHS.task />, onSelect: () => onNew(), keys: keyText('newNote') },
            { key: 'kanban', label: t('newMenu.kanban'), icon: <NEW_GLYPHS.kanban />, onSelect: () => onNewKanban() },
            ...(templateOptions ?? []).map((opt, idx) =>
              idx === 0 ? { ...opt, sectionBefore: t('templates.title') } : opt,
            ),
          ]}
        />
      </div>
      )}

      {/* Folder filter chip - same shared chip the notes list renders. */}
      <ListFilterChips
        folderName={activeFolderName}
        tag={activeTag}
        onClearFolder={onClearFolder}
        onClearTag={onClearTag}
      />

      {/* Row 3 -- sort/view prefs + search */}
      <div className="shrink-0 px-3 py-2 md:p-3 border-b border-divider relative">
        <div className="flex items-stretch gap-2">
          <ListSearchInput
            inputRef={searchInputRef}
            value={search}
            onChange={setSearch}
            placeholder={tr('tasksList.searchPlaceholder')}
          />
          <HoverLabel label={tr('tasksList.sortOptions')} position="above-end">
          <button
            ref={listPrefsButtonRef}
            type="button"
            onClick={() => setShowListPrefs((v) => !v)}
            aria-label={tr('tasksList.sortOptions')}
            aria-expanded={showListPrefs}
            className={`shrink-0 inline-flex items-center justify-center w-10 h-10 rounded-md border transition ${
              showListPrefs
                ? 'bg-accent/10 border-accent text-accent-strong'
                : 'bg-surface-2 border-divider text-pn-soft hover:border-accent hover:text-accent'
            }`}
          >
            <FunnelSimple />
          </button>
          </HoverLabel>
        </div>
        {showListPrefs && (
          <ListPrefsPopover
            store={listPrefsStore}
            onChange={onListPrefsChange}
            onClose={() => setShowListPrefs(false)}
            anchorRef={listPrefsButtonRef}
            className="absolute end-3 top-full mt-1"
            pillar="tasks"
            calendarRows
            groupOptions={groupOptionsForView('tasks')}
          />
        )}
      </div>

      {/* Row 4 -- Quick-add */}
      <div className="shrink-0 px-3 py-2 border-b border-divider">
        {/* Form submit catches Android IME keyboards whose Done/Enter key fires
            keydown with isComposing/keyCode 229 (or IME_ACTION_DONE without
            keydown) and commits composition right before submit. Desktop CJK
            conversion Enter does not fire form submit; plain Enter calls
            preventDefault() in onKeyDown so it never double-submits. */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const text = taskInputRef.current?.value ?? taskDraft;
            if (!text.trim()) return;
            onSetTaskDraft('');
            void onAddQuickTask(text);
          }}
          className="flex items-center gap-2 rounded-md bg-surface-2 border border-divider px-3 py-2 focus-within:border-accent"
        >
          <Plus className="text-pn-muted shrink-0" />
          <input
            ref={taskInputRef}
            tabIndex={mobileTabIndex}
            value={taskDraft}
            onChange={(e) => onSetTaskDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isImeComposing(e)) {
                e.preventDefault();
                const text = taskInputRef.current?.value ?? taskDraft;
                if (!text.trim()) return;
                onSetTaskDraft('');
                void onAddQuickTask(text);
              }
            }}
            placeholder={tr('tasksList.quickAddPlaceholder')}
            enterKeyHint="done"
            className="flex-1 min-w-0 bg-transparent text-row focus:outline-none placeholder:text-pn-muted"
          />
        </form>
        {quickTaskPreview && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-meta">
            {quickTaskPreview.priority && (
              <span className={`pn-task-priority-chip !cursor-default ${taskPriorityToneClass(quickTaskPreview.priority)}`}>
                <Flag weight="fill" className="pn-task-priority-ico" aria-hidden="true" />
                <span>{taskPriorityLabel(quickTaskPreview.priority)}</span>
              </span>
            )}
            {quickTaskPreview.reminder && (
              <span className={`${quickTaskPreview.reminder.time ? 'pn-task-reminder-chip' : 'pn-task-date-chip'} !cursor-default`}>
                {quickTaskPreview.reminder.time
                  ? <BellSimple className="pn-task-reminder-ico" aria-hidden="true" />
                  : <CalendarBlank className="pn-task-reminder-ico" aria-hidden="true" />}
                <span>{formatTaskReminderLabel(quickTaskPreview.reminder, quickTaskPreview.today)}</span>
              </span>
            )}
            {quickTaskPreview.shownParts.map((part, idx) => (
              <button
                key={idx}
                type="button"
                title={tr('quickAdd.keepAsText')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onSetTaskDraft(quotePart(taskDraft, part.text))}
                className="rounded bg-accent/15 px-1.5 py-0.5 text-meta text-accent-strong hover:bg-accent/25 transition"
              >
                {part.text}
              </button>
            ))}
            {quickTaskPreview.hint && quickTaskMod && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onSetTaskDraft(quickTaskMod.replaceShorthandWithPlain(taskDraft, quickTaskPreview.parsed))}
                className="text-meta text-pn-muted hover:text-accent transition"
              >
                {tr('quickAdd.plainHint', { words: quickTaskPreview.hint })}
              </button>
            )}
          </div>
        )}
      </div>
      <div className="shrink-0 px-3 py-1.5 border-b border-divider flex flex-col gap-1.5">
        {hasAnyDate && viewMode !== 'grid' && (
          <KindChips
            bare
            variant="surface"
            expandActive
            leadingIcon={{ Icon: CalendarBlank, label: tr('taskReminder.filterLabel') }}
            kinds={dateKindChips}
            value={activeDateFilter}
            onChange={handleDateFilterChange}
            tabIndex={mobileTabIndex}
          />
        )}
        {hasAnyPriority && viewMode !== 'grid' && (
          <KindChips
            bare
            variant="surface"
            expandActive
            leadingIcon={{ Icon: Flag, label: tr('taskPriority.filterLabel') }}
            kinds={priorityKindChips}
            value={activePriorityFilter}
            onChange={handlePriorityFilterChange}
            tabIndex={mobileTabIndex}
          />
        )}
        <Switch
          icon={showDoneTasks ? <Eye className="text-accent" /> : <EyeSlash className="text-pn-muted" />}
          label={<span className="truncate">{tr('tasksList.showCompleted')}</span>}
          checked={showDoneTasks}
          onChange={(on) => onSetShowDoneTasks(on)}
          className="py-0.5 gap-2 select-none"
          labelClassName="flex items-center gap-1.5 min-w-0 text-small text-pn-muted"
        />
      </div>
      {activeDateFilter === 'pastDue' && movableOverdueTasks.length > 0 && viewMode !== 'grid' && (
        <div
          data-past-due-strip=""
          className="shrink-0 px-3 py-1.5 border-b border-divider bg-danger/5 dark:bg-danger/10 flex items-center justify-between gap-2 text-small"
        >
          <span className="text-danger font-medium tabular-nums truncate min-w-0">
            {tr('taskReminder.pastDueCount', { count: movableOverdueTasks.length })}
          </span>
          <button
            type="button"
            disabled={rescheduling}
            onClick={() => void handleMoveAllToToday()}
            tabIndex={mobileTabIndex}
            className="shrink-0 inline-flex items-center gap-1 font-semibold text-accent hover:underline disabled:opacity-50 whitespace-nowrap"
          >
            <CalendarDot className="shrink-0" aria-hidden="true" />
            <span>
              {movableOverdueTasks.length === 1
                ? tr('calendar.moveToToday')
                : tr('taskReminder.moveAllToToday')}
            </span>
          </button>
        </div>
      )}

      {/* Content -- the tile grid, or the pane's one list shape */}
      <PullToSyncBar {...pull} />
      <div
        ref={list.ref as React.RefObject<HTMLDivElement>}
        onScroll={(e) => list.onScroll(e.currentTarget)}
        className="flex-1 overflow-y-auto overscroll-y-contain"
        onMouseDown={suppressShiftTextSelection}
      >
        {viewMode !== 'grid' && calendarCard && <ul>{todayRow}{todayOpen && calendarCard}</ul>}
        {viewMode === 'grid' ? (
          <>
            {taskContainingNotes.length === 0 && (filteredEmpty ?? (completelyEmpty ? fullEmptyState : (
              <EmptyState compact>
                {search.trim()
                  ? tr('notes:empty.noMatches')
                  : !listPrefs.showNoteTasks
                    ? tr('tasksList.noTaskListsYet')
                    : tr('tasksList.noItemsWithTasks')}
              </EmptyState>
            )))}
            {(taskContainingNotes.length > 0 || importEntry || searchEntry || filterEntry) && (
              <ul className={itemGridClass(true)}>
                {calendarCard && todayRow}
                {todayOpen && calendarCard}
                {taskNoteItems(true)}
                {searchEntry}
                {revealedAll && filterEntry}
                {revealedAll && importEntry}
              </ul>
            )}
          </>
        ) : (
          <>
            {showNoteBand && taskContainingNotes.length > 0 && (
              <div className="border-b border-divider">
                <div className={`${SETTINGS_EYEBROW} px-4 pt-3 pb-1 !text-pn-muted`}>
                  {/* With the tasks of other items switched off, only task
                      lists are left, and the heading says so. */}
                  {tr(listPrefs.showNoteTasks ? 'tasksList.itemsWithTasks' : 'calendar.kinds.task')}
                </div>
                <ul>{taskNoteItems(false)}</ul>
              </div>
            )}
            {/* The heading names the groups under it, so it stays away when
                there are none and the pane's own empty line stands alone. */}
            {showNoteBand && taskGroups.length > 0 && (
              <div className={`${SETTINGS_EYEBROW} px-4 pt-3 pb-1 !text-pn-muted`}>
                {tr('tasksList.allTasks')}
              </div>
            )}
            {aggregatedTasksSection}

        {/* One entry for both list shapes, at the end of whatever the
            pane just drew. The grid puts its own tile inside the grid. */}
        {/* Held back until the slice covers the whole list, so an entry is
            never drawn mid-list and then pushed down by the next slice. */}
        {(searchEntry || (revealedAll && (filterEntry || importEntry))) && (
          <ul>{searchEntry}{revealedAll && filterEntry}{revealedAll && importEntry}</ul>
        )}
          </>
        )}
      </div>
      {reminderPicker && onSetTaskReminder && (
        <Suspense fallback={null}>
          <TaskReminderPopover
            open
            anchorRef={reminderAnchorRef}
            current={reminderPicker.task.reminder ?? null}
            alertsUnlocked={alertsUnlocked}
            showPro={showPro}
            onUpgrade={() => onUpgradeAlerts?.()}
            onSave={(next) => void onSetTaskReminder(reminderPicker.task, next)}
            onClose={() => setReminderPicker(null)}
          />
        </Suspense>
      )}
      {priorityPicker && onSetTaskPriority && (
        <Suspense fallback={null}>
          <TaskPriorityPopover
            open
            anchorRef={priorityAnchorRef}
            current={priorityPicker.task.priority ?? null}
            onSave={(next) => void onSetTaskPriority(priorityPicker.task, next)}
            onClose={() => setPriorityPicker(null)}
          />
        </Suspense>
      )}
    </>
  );
}

type TaskActions = Pick<TasksListProps, 'onToggleTask' | 'onOpenTaskSource' | 'onOpenNoteLink'> & {
  onOpenReminder: (task: TaskItem, anchor: HTMLElement) => void;
  onOpenPriority: (task: TaskItem, anchor: HTMLElement) => void;
};

const TaskLine = memo(function TaskLine({ task: t, pendingChecked, readOnly, editable, priorityEditable, actions }: {
  task: TaskItem;
  pendingChecked: boolean;
  readOnly: boolean;
  editable: boolean;
  priorityEditable: boolean;
  actions: React.RefObject<TaskActions>;
}) {
  const { t: tr } = useTranslation('shell');
  const checked = t.checked || pendingChecked;
  const reminder = t.reminder;
  const priority = t.priority;
  const done = t.done;
  const hasAttachments = (t.files ?? 0) > 0 || (t.pictures ?? 0) > 0;
  const taskLinks = t.links;
  const hasLinks = Boolean(taskLinks && taskLinks.length > 0);
  const hasMeta = Boolean(priority || reminder || done || hasAttachments || hasLinks);
  const plainText = useMemo(() => stripToPlainText(t.text), [t.text]);
  const hasText = plainText.length > 0;
  const todayIso = reminder || done ? toLocalIso(new Date()) : '';
  const doneFull = done ? tr('taskDone.label', { when: taskDoneFullLabel(done) }) : '';
  const remLabel = reminder ? formatTaskReminderLabel(reminder, todayIso) : '';
  const repeatText = reminder?.repeat ? formatTaskRepeatLabel(reminder.repeat, tr) : '';
  const overdue = reminder && !checked ? isTaskReminderOverdue(reminder) : false;
  return (
    <li
      className="pn-lazy-row group flex items-start gap-2.5 px-4 py-1.5 hover:bg-surface-1/60 transition"
    >
      <TaskCheckbox
        checked={checked}
        data-pn-read-only-task={readOnly ? '1' : undefined}
        onChange={(event) => void actions.current.onToggleTask(t, event.target.checked)}
        aria-label={checked ? tr('tasksList.markIncomplete') : tr('tasksList.markComplete')}
        className="mt-0.5"
      />
      <div className="flex-1 min-w-0">
        {(hasText || (!hasAttachments && !hasLinks)) && (
          <ClampedTaskText
            text={t.text}
            plainText={plainText}
            checked={checked}
            onClick={() => void actions.current.onOpenTaskSource(t)}
          />
        )}
        {hasMeta && (
          <div className={`${hasText ? 'mt-1' : 'mt-0.5'} flex flex-wrap items-center gap-1.5`}>
            {priority && (
              <button
                type="button"
                disabled={!priorityEditable}
                onClick={(e) => {
                  e.stopPropagation();
                  if (priorityEditable) actions.current.onOpenPriority(t, e.currentTarget);
                }}
                aria-label={`${tr('taskPriority.edit')}: ${tr(`taskPriority.level.${priority}`)} (${taskPriorityLabel(priority)})`}
                className={`pn-task-priority-chip ${taskPriorityToneClass(priority)}${checked ? ' pn-task-priority-done' : ''}`}
              >
                <Flag weight="fill" className="pn-task-priority-ico" aria-hidden="true" />
                <span>{taskPriorityLabel(priority)}</span>
              </button>
            )}
            {reminder && (() => {
              const splitAlert = Boolean(reminder.time && (reminder.start || (reminder.alertDay && reminder.alertDay !== reminder.day)));
              const overdueClass = checked
                ? ' pn-task-reminder-done'
                : overdue
                  ? ' pn-task-reminder-overdue'
                  : '';
              if (splitAlert) {
                const dateRangeLabel = formatTaskDateRangeLabel(reminder, todayIso);
                const alertText = formatTaskAlertLabel(reminder, todayIso);
                return (
                  <>
                    <button
                      type="button"
                      disabled={!editable}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (editable) actions.current.onOpenReminder(t, e.currentTarget);
                      }}
                      aria-label={`${tr('taskReminder.edit')}: ${remLabel}${repeatText ? `, ${repeatText}` : ''}`}
                      className={`pn-task-date-chip max-w-full text-meta${overdueClass}`}
                    >
                      <CalendarBlank className="shrink-0" aria-hidden="true" />
                      <span className="truncate">{dateRangeLabel}</span>
                      {repeatText && (
                        <>
                          <span className="opacity-60" aria-hidden="true">·</span>
                          <RepeatGlyph className="shrink-0" aria-hidden="true" />
                          <span className="truncate">{repeatText}</span>
                        </>
                      )}
                    </button>
                    {alertText && (
                      <button
                        type="button"
                        disabled={!editable}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (editable) actions.current.onOpenReminder(t, e.currentTarget);
                        }}
                        aria-label={`${tr('taskReminder.edit')}: ${alertText}`}
                        className={`pn-task-reminder-chip max-w-full text-meta${checked ? ' pn-task-reminder-done' : ''}`}
                      >
                        <BellSimple className="shrink-0" aria-hidden="true" />
                        <span className="truncate">{alertText}</span>
                      </button>
                    )}
                  </>
                );
              }
              return (
                <button
                  type="button"
                  disabled={!editable}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (editable) actions.current.onOpenReminder(t, e.currentTarget);
                  }}
                  aria-label={`${tr('taskReminder.edit')}: ${remLabel}${repeatText ? `, ${repeatText}` : ''}`}
                  className={`${reminder.time ? 'pn-task-reminder-chip' : 'pn-task-date-chip'} max-w-full text-meta${overdueClass}`}
                >
                  {reminder.time
                    ? <BellSimple className="shrink-0" aria-hidden="true" />
                    : <CalendarBlank className="shrink-0" aria-hidden="true" />}
                  <span className="truncate">{remLabel}</span>
                  {repeatText && (
                    <>
                      <span className="opacity-60" aria-hidden="true">·</span>
                      <RepeatGlyph className="shrink-0" aria-hidden="true" />
                      <span className="truncate">{repeatText}</span>
                    </>
                  )}
                </button>
              );
            })()}
            {done && (
              <HoverLabel label={doneFull} position="below" inline>
                <span role="img" aria-label={doneFull}>
                  <Badge icon={<CheckCircle weight="fill" className="text-success" aria-hidden="true" />}>
                    {tr('taskDone.label', { when: taskDoneDayLabel(done, todayIso) })}
                  </Badge>
                </span>
              </HoverLabel>
            )}
            {hasAttachments && (
              <span className="inline-flex shrink-0 items-center gap-1.5">
                <ItemCounts
                  counts={{ files: t.files, pictures: t.pictures }}
                  muted={checked}
                  onClick={(e) => {
                    e.stopPropagation();
                    void actions.current.onOpenTaskSource(t);
                  }}
                />
              </span>
            )}
            {taskLinks?.map((link, idx) => {
              const display = link.label || noteLinkDisplayText(link.target);
              return (
                <button
                  key={`${link.target}-${idx}`}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    actions.current.onOpenNoteLink?.(link.target, t.noteId);
                  }}
                  className={`inline-flex items-center gap-1 max-w-full text-meta hover:underline underline-offset-2 transition ${
                    checked
                      ? 'text-pn-muted hover:text-pn'
                      : 'text-accent hover:text-accent-hover'
                  }`}
                >
                  <NotePencil className="shrink-0" aria-hidden="true" />
                  <span className="truncate">{display}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-0.5 mt-0.5">
        {!priority && priorityEditable && !checked && (
          <HoverLabel label={tr('taskPriority.set')} position="below-end">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                actions.current.onOpenPriority(t, e.currentTarget);
              }}
              aria-label={tr('taskPriority.set')}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-pn-muted opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-50 hover:bg-accent/10 hover:text-accent transition"
            >
              <Flag aria-hidden="true" />
            </button>
          </HoverLabel>
        )}
        {!reminder && editable && !checked && (
          <HoverLabel label={tr('taskReminder.set')} position="below-end">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                actions.current.onOpenReminder(t, e.currentTarget);
              }}
              aria-label={tr('taskReminder.set')}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-pn-muted opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-50 hover:bg-accent/10 hover:text-accent transition"
            >
              <CalendarBlank aria-hidden="true" />
            </button>
          </HoverLabel>
        )}
      </div>
    </li>
  );
});

/* ── Clamped task text with See more / See less ──────────────── */

/** Only visible text participates in layout reads, including on resize. */
const clampMeasures = new Set<() => void>();
const clampTargets = new Map<Element, () => void>();
const runClampMeasures = () => clampMeasures.forEach((m) => m());
let clampObserver: IntersectionObserver | null = null;
function watchClamp(el: Element, measure: () => void): () => void {
  if (clampTargets.size === 0) window.addEventListener('resize', runClampMeasures);
  clampTargets.set(el, measure);
  if (typeof IntersectionObserver === 'undefined') {
    clampMeasures.add(measure);
    measure();
  } else {
    clampObserver ??= new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const read = clampTargets.get(entry.target);
        if (!read) continue;
        if (entry.isIntersecting) { clampMeasures.add(read); read(); }
        else clampMeasures.delete(read);
      }
    });
    clampObserver.observe(el);
  }
  return () => {
    clampMeasures.delete(measure);
    clampTargets.delete(el);
    clampObserver?.unobserve(el);
    if (!clampTargets.size) {
      window.removeEventListener('resize', runClampMeasures);
      clampObserver?.disconnect();
      clampObserver = null;
    }
  };
}

function ClampedTaskText({ text, plainText, checked, onClick }: {
  text: string;
  plainText: string;
  checked: boolean;
  onClick: () => void;
}) {
  const { t: tr } = useTranslation('shell');
  const textRef = useRef<HTMLSpanElement>(null);
  const [clamped, setClamped] = useState(false);
  const [expanded, setExpanded] = useState(false);

  // Detect whether the text overflows the clamp.
  const measure = useCallback(() => {
    const el = textRef.current;
    if (!el || expanded) return;
    setClamped(el.scrollHeight > el.clientHeight + 1);
  }, [expanded]);

  useEffect(() => {
    const el = textRef.current;
    if (el) return watchClamp(el, measure);
  }, [measure, text]);

  // Reset expansion when text changes (e.g. task toggled).
  useEffect(() => setExpanded(false), [text]);

  return (
    <span className="flex-1 min-w-0">
      <button
        onClick={onClick}
        className={`w-full text-start text-row leading-snug ${
          checked
            ? 'pn-task-done-row'
            : 'text-pn'
        }`}
        aria-label={tr('tasksList.openSourceNote')}
      >
        <span
          ref={textRef}
          className={`break-words ${expanded ? '' : 'line-clamp-2'}`}
          dir="auto"
        >
          {plainText ? plainText : <span className="text-pn-muted italic">{tr('tasksList.empty')}</span>}
        </span>
      </button>
      {clamped && !expanded && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setExpanded(true); }}
          className="text-small text-accent hover:underline mt-0.5"
        >
          {tr('tasksList.seeMore')}
        </button>
      )}
      {expanded && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setExpanded(false); }}
          className="text-small text-accent hover:underline mt-0.5"
        >
          {tr('tasksList.seeLess')}
        </button>
      )}
    </span>
  );
}
