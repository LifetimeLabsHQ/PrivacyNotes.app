import { taskFailure } from './taskError';
import { lazyModal } from '../chunkLoad';
import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import type { View } from '../views';
import type { ContextMenuItem } from '../ContextMenu';
import { EditorPanes } from '../notesView/paneDividers';
import { otherSide, type Side } from '../notesView/sideBySide';
import type { TaskPort } from '../notesView/useStandalone';
import type { useTaskActions } from '../notesView/useTaskActions';
import { TaskListHeader, TaskNewDropdown } from '../TasksList';
import { checkedTaskBehavior } from '../userSettings';
import { setPillarPrefs } from '../listPrefs';
import { ListFilterChips } from '../ListFilterChips';
import { ArrowLeft, ArrowRight, ArrowSquareOut, CaretLeft, DotsThree, ListPlus, PILLAR_GLYPHS, X } from '../icons';
import { NewButtonDock, type NewMenuOption } from '../NewButton';
import { Badge, Button, EmptyState, IconButton, ListPaneHeader } from '../ui';
import { useAndroidPaneBack } from '../androidBack';
import { useEscapeToClose } from '../useEscapeToClose';
import { useToday } from '../ListGroupHeader';
import { useProgressiveReveal } from '../useProgressiveReveal';
import { formatDay } from '../intlFormat';
import { isDemoMode } from '../demo';
import { taskPriorityLabel } from '../taskPrioritySyntax';
import { taskToggleKey } from '../useDeferredTaskToggle';
import { extractAllTasks, type TaskItem } from './extract';
import { dateLabels, filterTasks, listSections, taskViews, type TaskFilters, type TaskRow, type TaskView } from './taskViews';
import { TaskNavigation, TaskFilterButton, TaskSortButton, useTaskLabels } from './TaskNavigation';
import { TaskComposer } from './TaskComposer';
import { SearchHighlights } from '../search/Highlights';
import { useIsTouchDevice } from '../useIsMobile';
import { SourceHeading, TaskRows, taskLayout } from './TaskRows';
import { deriveDisplayTitle } from '../notesViewUtils';
import { queryMatchesFields } from '../textMatch';
import type { TaskToggle } from './noteWrites';
import type { FieldChange } from './TaskFields';
import type { TaskAction } from './taskChanges';
import { standaloneOf } from './standaloneProjection';

const TaskDetail = lazyModal(() => import('./TaskDetail').then(m => m.default));
const GroupEditor = lazyModal(() => import('./TaskGroupEditor').then(m => m.default));

interface Props {
  port: TaskPort;
  owners: LocalNote[];
  selected: LocalNote | null;
  actions: Pick<ReturnType<typeof useTaskActions>, 'handleToggleTask' | 'handleSetTaskPriority' | 'handleSetTaskReminder'>;
  onView: (view: View) => void;
  editorRef?: (element: HTMLElement | null) => void;
  onOpenViewTab?: (id: string) => void;
  onOpenTaskSplit?: (view: TaskView) => void;
  onContextMenu?: (event: React.MouseEvent, items: ContextMenuItem[]) => void;
  taskSplit?: {
    left: TaskView; right: TaskView; focusAt: Side; stacked: boolean;
    onFocus: (side: Side) => void; onCloseSide: (side: Side) => void;
  };
  onOpenSource: (source: TaskRow) => void;
  onOpenTaskTab: (owner: LocalNote, task?: TaskRow['task']) => void;
  onDocument: (board?: boolean | 'kanban' | 'matrix') => void;
  documentOpen?: boolean;
  onCloseDocument?: () => Promise<void> | void;
  onLink: (target: string, noteId: string) => void;
  tabs: ReactNode;
  newTabButton?: ReactNode;
  divider: ReactNode;
  phone: boolean;
  chromeHidden: boolean;
  input: RefObject<HTMLInputElement | null>;
  search: RefObject<HTMLInputElement | null>;
  folder: string | null;
  templateOptions: NewMenuOption[];
  inScope: (row: LocalNote) => boolean;
  gatedKey: string;
}

type GroupEdit = 'new' | { group: LocalNote; section?: string } | null;
type Detail = { key: string; stepsFor?: string } | null;
type Notice = { message: string; row?: LocalNote };

export default function TaskWorkspace({ port, owners, selected, actions, onView, onDocument, documentOpen = false, onCloseDocument, onLink, onOpenSource, onOpenTaskTab,
  editorRef, taskSplit, onOpenViewTab, onOpenTaskSplit, onContextMenu, phone, chromeHidden, tabs, newTabButton, divider, input, search, folder, inScope, gatedKey, templateOptions }: Props) {
  const { t } = useTranslation(['shell', 'notes', 'common']);
  const { controls, settings } = port;
  const { listPrefs: prefs, userSettings } = settings;
  const { selectedTag, selectedFolder, setSelectedTag, setSelectedFolder, setDrawerOpen } = controls;
  const today = useToday();
  const gated = useMemo(() => new Set(gatedKey.split(' ')), [gatedKey]);
  const index = useMemo(() => {
    const scope = selectedTag || selectedFolder ? owners.filter(n => n.type === 'taskGroup' || inScope(n)) : owners;
    return taskViews(scope, n => gated.has(n.id), today, prefs);
  }, [owners, gated, today, prefs, selectedTag, selectedFolder, inScope]);

  // A filter can unmount the last row. Its pending tick must check the
  // latest owner even when the old list flushes during cleanup.
  const live = useRef({ owners, gated, port });
  useLayoutEffect(() => { live.current = { owners, gated, port }; });
  const taskOwner = useCallback((task: TaskItem) => {
    const { owners, gated, port } = live.current;
    const owner = owners.find(n => n.id === task.noteId);
    if (!owner || owner.deleted || owner.trashed || owner.archived || owner.locked || owner.type === 'template' ||
        !port.open || gated.has(owner.id) || port.gated(owner) || (task.standalone && !port.writable)) return;
    const key = taskToggleKey(task);
    const valid = extractAllTasks([owner]).some(t => !t.standalone?.history && taskToggleKey(t) === key &&
      t.text === task.text && t.checked === task.checked && t.standalone?.revision === task.standalone?.revision);
    return valid ? owner : undefined;
  }, []);
  const label = useTaskLabels(index);
  const [localView, setLocalView] = useState<TaskView>(() => port.place?.view ??
    (isDemoMode() ? 'today' : index.rows.length || index.groups.size ? 'all' : 'inbox'));
  const split = !phone && !chromeHidden && taskSplit && label(taskSplit.left) && label(taskSplit.right) ? taskSplit : undefined;
  const view = split ? split[split.focusAt] : port.activeView ?? localView;
  const active = label(view) ? view : 'all';
  const setView = port.setActiveView ?? setLocalView;
  const [savedFilters, setFilters] = useState<Partial<Record<TaskView, TaskFilters>>>(() =>
    port.place ? { [port.place.view]: port.place.filters } : {});
  const defaults = useMemo<TaskFilters>(() => (settings.showDoneTasks ? { includeDone: true } : {}), [settings.showDoneTasks]);
  const filters = savedFilters[active] ?? defaults;
  function filter(next: TaskFilters) { setFilters(prev => ({ ...prev, [active]: next })); }
  const { setPage } = port;
  const lists = port.page === 'lists';
  const showingLists = !documentOpen && (phone || chromeHidden) && lists;
  const openDocumentId = documentOpen ? selected?.id ?? null : null;
  const [groupEdit, setGroupEdit] = useState<GroupEdit>(null);
  const [detail, setDetail] = useState<Detail>(null);
  const edit = port.intent === 'list' ? 'new' : groupEdit;
  const back = useRef<TaskView[]>([]);
  const forward = useRef<TaskView[]>([]);
  function showLists() { setPage('lists'); }
  const returningToRows = useRef(false);
  function hideLists() {
    returningToRows.current = true;
    setPage('rows');
  }
  const select = useCallback((next: TaskView, push = true) => {
    if (next !== view) {
      if (push) { back.current.push(active); forward.current.length = 0; }
      setView(next);
    }
    setPage('rows');
    setDetail(null);
    if (documentOpen && onCloseDocument) void onCloseDocument();
    else port.close?.();
  }, [active, view, documentOpen, onCloseDocument, port, setPage, setView]);
  function history(from: TaskView[], to: TaskView[]) {
    const next = from.pop();
    if (next) { to.push(active); select(next, false); }
  }
  useLayoutEffect(() => {
    if (selected?.type === 'taskGroup' && !port.gated(selected)) {
      if (index.groups.has(selected.id)) {
        setView(`group/${selected.id}`);
        setPage('rows');
        setDetail(null);
      }
      port.close();
    }
    if (port.intent === 'add' && lists) setPage('rows');
    if (port.intent === 'inbox') {
      if (active !== 'inbox' || lists || detail) select('inbox');
      else {
        input.current?.focus();
        port.clear();
      }
    }
  }, [selected, index.groups, port, lists, active, detail, input, select, setPage, setView]);
  useEscapeToClose(hideLists, showingLists && (phone ? 'keyboard' : true));
  useAndroidPaneBack(() => {
    if (documentOpen) return false;
    if (detail || selected || edit) return true;
    if (filters.search && (showingLists || !phone)) {
      filter({ ...filters, search: '' });
      return true;
    }
    if (!phone || showingLists) return false;
    showLists();
    return true;
  });
  function create() { setGroupEdit('new'); }
  const dock = useContext(NewButtonDock);
  const newProps = {
    onNew: port.writable ? () => port.begin('add') : () => onDocument(),
    onList: port.writable ? create : undefined,
    onDocument: () => onDocument(),
    onNewKanban: () => onDocument('kanban'),
    onNewMatrix: () => onDocument('matrix'),
    templateOptions,
  };
  const header = (
    <TaskListHeader hiddenViews={userSettings.hiddenViews} onSelectView={onView} onOpenDrawer={() => setDrawerOpen(true)} {...newProps} />
  );
  const chips = <ListFilterChips folderName={folder} tag={selectedTag} onClearFolder={() => setSelectedFolder(null)}
    onClearTag={() => setSelectedTag(null)} />;
  const navigation = phone || chromeHidden ? (
    <IconButton label={t('calendar.kinds.task')} data-tasks-show-lists="" onClick={showLists}><CaretLeft /></IconButton>
  ) : !split && (
    <>
      <IconButton label={t('common:actions.back')} disabled={!back.current.length} onClick={() => history(back.current, forward.current)}><ArrowLeft /></IconButton>
      <IconButton label={t('common:actions.next')} disabled={!forward.current.length} onClick={() => history(forward.current, back.current)}><ArrowRight /></IconButton>
    </>
  );
  function moveTarget(side: Side) {
    if (!split || !port.writable) return;
    const other = otherSide(side);
    const destination = split[other];
    if (destination === 'inbox') return { label: t('standalone.inbox'), groupId: null, side: other };
    const group = destination.startsWith('group/') && index.groups.get(destination.slice(6));
    if (!group || group.locked || port.gated(group)) return;
    const record = standaloneOf(group);
    if (record.kind === 'group') return { label: group.title, groupId: group.id, side: other, spaceId: record.value.spaceId };
  }
  const sides: Side[] = split ? ['left', 'right'] : ['left'];
  return (
    <>
      {(!phone && !chromeHidden || showingLists) ? (
        <aside data-drawer-swipe="" data-pane="list" className="pn-list-panel flex w-full md:w-[var(--pn-list-render)] min-h-0 shrink-0 flex-col bg-surface-1">
          <TaskNavigation filters={filters} set={filter} onOpenViewTab={onOpenViewTab} onOpenTaskSplit={onOpenTaskSplit}
            splitOther={split ? split[otherSide(split.focusAt)] : undefined} openDocumentId={openDocumentId}
            onContextMenu={onContextMenu} editGroup={group => setGroupEdit({ group })} current={active} index={index} port={port} select={select} onOpenTaskTab={onOpenTaskTab}
            header={header} filterChips={chips} search={search} backToTasks={showingLists ? hideLists : undefined}
            create={create} createBoard={() => onDocument('kanban')} archive={() => {
              if (phone) setPage('archive');
              onView('archive');
            }} />
        </aside>
      ) : !documentOpen && dock.docked && dock.slot ? (
        <TaskNewDropdown {...newProps} />
      ) : null}
      {!phone && divider}
      {!documentOpen && (
        <main data-pane="editor" data-tasks-root="" data-tasks-access={port.writable ? 'writer' : 'reader'} data-tasks-view={active} ref={editorRef}
          className={'pn-editor-pane min-h-0 min-w-0 flex-1 flex-col bg-surface-2 relative ' + (showingLists ? 'hidden' : 'flex')}>
          {tabs}
          <EditorPanes split={!!split} stacked={split?.stacked}>
            {sides.map(side => {
              const target = split?.[side] ?? active;
              const focused = !split || side === split.focusAt;
              return (
                <TaskListPane key={target} side={side} taskSplit={split} active={target} title={label(target)}
                  navigation={navigation} filters={savedFilters[target] ?? defaults}
                  filter={next => setFilters(prev => ({ ...prev, [target]: next }))} quickMoveTarget={moveTarget(side)}
                  selected={focused ? selected : null} detail={focused ? detail : null}
                  {...{ port, owners, taskOwner, actions, index, today, select, setGroupEdit, setDetail, showingLists, returningToRows,
                    phone, input, onLink, onOpenSource, onOpenTaskTab, newTabButton }} />
              );
            })}
          </EditorPanes>
        </main>
      )}
      {edit && (edit === 'new' || (!port.gated(edit.group) && index.groups.has(edit.group.id))) && (
        <GroupEditor port={port} group={edit === 'new' ? null : edit.group} focusSection={edit === 'new' ? undefined : edit.section}
          onClose={() => { setGroupEdit(null); port.clear(); }}
          onSaved={next => {
            setGroupEdit(null);
            port.clear();
            select(next.trashed ? 'inbox' : `group/${next.id}`);
          }} />
      )}
    </>
  );
}

interface PaneProps extends Pick<Props, 'port' | 'owners' | 'selected' | 'actions' | 'onOpenSource' | 'onOpenTaskTab' | 'onLink' |
  'newTabButton' | 'phone' | 'input' | 'taskSplit'> {
  side: Side;
  taskOwner: (task: TaskItem) => LocalNote | undefined;
  index: ReturnType<typeof taskViews>;
  active: TaskView;
  title?: string;
  today: string;
  navigation: ReactNode;
  filters: TaskFilters;
  filter: (next: TaskFilters) => void;
  quickMoveTarget?: React.ComponentProps<typeof TaskRows>['quickMoveTarget'];
  select: (view: TaskView) => void;
  setGroupEdit: (edit: GroupEdit) => void;
  detail: Detail;
  setDetail: (detail: Detail) => void;
  showingLists: boolean;
  returningToRows: RefObject<boolean>;
}

function TaskListPane({ port, owners, taskOwner, selected, actions, onOpenSource, onOpenTaskTab, onLink, newTabButton, phone, input,
  taskSplit, side, index, active, title, today, navigation, filters, filter, quickMoveTarget, select, setGroupEdit,
  detail, setDetail, showingLists, returningToRows }: PaneProps) {
  const { t } = useTranslation(['shell', 'notes', 'common']);
  const { settings, setVisibleTasks } = port;
  const { listPrefs: prefs, userSettings } = settings;
  const focused = !taskSplit || taskSplit.focusAt === side;
  const idleInput = useRef<HTMLInputElement>(null);
  const initial = focused && port.place?.view === active ? port.place : undefined;
  const [folded, setFolded] = useState(new Set<string>());
  const [done, setDone] = useState<{ view: TaskView; open: boolean }>();
  const [notice, setNotice] = useState<Notice | null>(null);
  const isLiveTask = useCallback((task: TaskItem) => !!taskOwner(task), [taskOwner]);
  const list = useRef<HTMLDivElement>(null);
  const focus = useRef(initial?.focus);
  const restore = useRef(initial);
  const group = active.startsWith('group/') ? index.groups.get(active.slice(6)) : undefined;
  const source = active.startsWith('document/') ? index.sources.get(active.slice(9)) : undefined;
  const sortKey = `taskSort:${active}` as const;
  const preference = prefs[sortKey];
  const behavior = checkedTaskBehavior(userSettings.sinkCheckedTasks ?? true, userSettings.groupCheckedTasks ?? false);
  const isList = active === 'all' || active === 'inbox' || active.startsWith('group/');
  const includeGroupedDone = behavior === 'group' && isList;
  const defaultIncludeDone = isList && behavior !== 'group' ? true : !!settings.showDoneTasks;
  const includeListDone = isList && (behavior === 'group' || (filters.includeDone ?? true));
  const results = useMemo(() => filterTasks(index.rows, active, filters, preference, behavior, includeListDone),
    [index, active, filters, preference, behavior, includeListDone]);
  const emptySources = useMemo(() => {
    if ((active !== 'boards' && active !== 'legacy') || filters.priority || filters.date || (active === 'boards' && filters.hideBoards)) return [];
    const shown = new Set(results.selected.map(r => r.owner.id));
    const match = filters.search?.trim() ? queryMatchesFields(filters.search.trim()) : undefined;
    const pool = active === 'boards'
      ? [...index.boards.values()]
      : [...index.sources.values()].filter(n => n.type === 'task' && !index.boards.has(n.id));
    return pool
      .filter(n => !shown.has(n.id) && (!match || match([deriveDisplayTitle(n), ...n.tags])))
      .sort((a, b) => deriveDisplayTitle(a).localeCompare(deriveDisplayTitle(b)));
  }, [active, filters.hideBoards, filters.priority, filters.date, filters.search, results.selected, index.boards, index.sources]);
  const sections = useMemo(() => listSections(group), [group]);
  const editSection = group && port.writable && !group.locked ? (section: string) => setGroupEdit({ group, section }) : undefined;
  const doneOpen = done?.view === active ? done.open : !!filters.includeDone;
  function setExpanded(id: string, open: boolean) {
    if (id === 'completed') setDone({ view: active, open });
    else setFolded(prev => {
      const next = new Set(prev);
      if (open) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function completed() {
    if (includeGroupedDone) setDone({ view: active, open: true });
  }
  const touch = useIsTouchDevice();
  const layout = useMemo(() => taskLayout(results.selected, active, touch, sections, results.sort ? behavior : 'sink', folded, doneOpen),
    [results, active, touch, sections, behavior, folded, doneOpen]);
  const reveal = useProgressiveReveal(() => initial?.count, layout.heights);
  const current = detail ? index.rows.find(r => r.key === detail.key) :
    selected && index.rows.find(r => r.owner.id === selected.id && !r.task.standalone?.history);
  const external = !current && detail?.stepsFor
    ? owners.find(n => n.id === detail.stepsFor && !n.deleted && !n.trashed && !n.archived)
    : selected?.type === 'taskItem' && !current ? selected : undefined;
  const pane = useRef<HTMLDivElement>(null);

  function remember() {
    if (focused) port.remember({ view: active, filters, focus: focus.current, top: list.current?.scrollTop ?? 0, count: reveal.visible });
  }
  const resetReveal = reveal.reset;
  const reset = useCallback(() => {
    focus.current = undefined;
    resetReveal();
    if (list.current) list.current.scrollTop = 0;
  }, [resetReveal]);
  const previousFilters = useRef(filters);
  useLayoutEffect(() => {
    if (filters !== previousFilters.current) {
      reset();
      if (filters.includeDone !== previousFilters.current.includeDone) setDone(undefined);
      previousFilters.current = filters;
    }
  }, [filters, reset]);
  const filtering = { facets: results.facets, filters, set: filter, defaultIncludeDone, prefs, update: (next: typeof prefs) =>
    settings.handleListPrefsChange(setPillarPrefs(userSettings.listPrefs, 'tasks', next)) };

  useLayoutEffect(() => {
    if (!focused) return;
    const saved = restore.current;
    if ((saved || returningToRows.current) && list.current && !showingLists) {
      if (saved) list.current.scrollTop = saved.top;
      const key = saved?.focus ?? focus.current;
      const row = key && [...list.current.querySelectorAll<HTMLElement>('[data-tasks-row]')].find(el => el.dataset.tasksRow === key);
      const fallback = returningToRows.current ? pane.current?.querySelector<HTMLElement>('[data-tasks-show-lists]') : null;
      ((row && row.querySelector<HTMLElement>('[data-tasks-title]')) || fallback)?.focus({ preventScroll: true });
      restore.current = undefined;
      returningToRows.current = false;
    }
    if (!showingLists) remember();
  });
  const open = (row: TaskRow, mode?: 'tab' | 'steps') => {
    focus.current = row.key;
    remember();
    if (mode === 'tab') {
      if (row.task.standalone) onOpenTaskTab(row.owner);
      else onOpenTaskTab(row.owner, row.task);
      return;
    }
    setDetail({ key: row.key, stepsFor: mode === 'steps' ? row.owner.id : undefined });
  };
  function close() {
    returningToRows.current = true;
    setDetail(null);
    if (selected || port.intent) port.close();
  }
  function created(row: LocalNote, list: string) {
    setNotice({ message: t('quickAdd.added', { title: list }), row });
  }
  async function mutate(owner: LocalNote, action: TaskAction) {
    try {
      await port.change([owner], action);
      if (action.kind === 'complete') completed();
      setNotice(null);
    } catch (error) { setNotice({ message: taskFailure(error, t) }); }
  }
  async function toggle(task: TaskToggle, checked: boolean) {
    if (!task.standalone) {
      await actions.handleToggleTask(task, checked);
      if (checked) completed();
      return;
    }
    const owner = taskOwner(task);
    if (!owner) { setNotice({ message: t('standalone.changed') }); return; }
    const d = standaloneOf(owner);
    if (checked && d.kind === 'task' && d.value.steps?.some(s => !s.checked)) {
      const row = index.rows.find(r => r.owner.id === task.noteId && !r.task.standalone?.history);
      if (row) open(row, 'steps');
      else setDetail({ key: owner.id, stepsFor: owner.id });
      return;
    }
    await mutate(owner, { kind: checked ? 'complete' : 'reopen' });
  }
  function change(row: TaskRow, field: FieldChange) {
    if (row.task.standalone) void mutate(row.owner, { kind: 'edit', ...field });
    else if ('priority' in field) void actions.handleSetTaskPriority(row.task, field.priority);
    else void actions.handleSetTaskReminder(row.task, field.reminder);
  }
  const count = results.openCount ?? results.selected.length;
  useLayoutEffect(() => {
    if (!focused) return;
    setVisibleTasks(count);
    return () => setVisibleTasks(undefined);
  }, [count, focused, setVisibleTasks]);
  const narrowed = !!(filters.search || filters.date || filters.priority || filters.hideBoards);
  const empty = narrowed ? t('standalone.noMatches') : active === 'completed' ? t('standalone.emptyDone') :
    active === 'scheduled' ? t('standalone.emptySchedule') : t('standalone.nothing');
  const focusPane = taskSplit && !focused ? () => taskSplit.onFocus(side) : undefined;
  return (
    <div ref={pane} data-side={taskSplit && side} className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-surface-2"
      onPointerDownCapture={focusPane} onFocusCapture={focusPane}>
      {taskSplit && focused && <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 bg-accent/55" />}
        <ListPaneHeader
          leading={(
            <>
              {navigation}
              <h1 className="min-w-0 truncate text-title font-semibold text-pn md:text-heading" dir="auto">{title}</h1>
              <span className="shrink-0 rounded-full bg-track px-2 py-0.5 text-meta font-medium text-pn-muted tabular-nums" data-tasks-results="">{count}</span>
            </>
          )}
          trailing={(
            <>
              {active === 'today' && !phone && !taskSplit && <span className="text-small text-pn-muted">{formatDay(today, 'weekdayDate')}</span>}
              {focused && newTabButton}
              {results.sort && <TaskSortButton key={active} sort={results.sort} onChange={next => {
                reset();
                filtering.update({ ...prefs, [sortKey]: next });
              }} />}
              <TaskFilterButton {...filtering} />
              {(group || source) && (
                <IconButton label={group ? t('standalone.moreOptions') : t('tasksList.openSourceNote')} data-tasks-list-options=""
                  onClick={() => group ? setGroupEdit({ group }) : port.inspect(source!)}>
                  {group ? <DotsThree /> : <ArrowSquareOut />}
                </IconButton>
              )}
              {taskSplit && <IconButton label={t('notes:editor.closeSide')} position="below-end"
                onClick={() => taskSplit.onCloseSide(side)}><X /></IconButton>}
            </>
          )}
        />
        <div data-tasks-scroll="" className={'flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pb-12 pt-3' + (taskSplit ? '' : ' md:px-[max(2rem,calc((100%-52rem)/2))]')} ref={list}
          onFocusCapture={e => { focus.current = e.target.closest<HTMLElement>('[data-tasks-row]')?.dataset.tasksRow; remember(); }}
          onScroll={e => { reveal.onScroll(e.currentTarget, layout.heights.length); remember(); }}>
          <TaskComposer port={focused ? port : { ...port, intent: null }} group={group} document={source} inToday={active === 'today'} today={today} input={focused ? input : idleInput} onCreated={created}
            trailing={editSection && (taskSplit || phone ? (
              <IconButton label={t('contacts.addSection')} position="below-end" data-tasks-add-section="" onClick={() => editSection('new')}><ListPlus /></IconButton>
            ) : (
              <Button action="add" className="shrink-0" data-tasks-add-section="" onClick={() => editSection('new')}>{t('contacts.addSection')}</Button>
            ))} />
          {active === 'notes' && (
            <p data-tasks-checklists="" className="mt-3 max-w-prose text-small text-pn-muted">
              {t(prefs.showNoteTasks ? 'standalone.noteChecks' : 'standalone.hiddenChecks')}
            </p>
          )}
          {notice && (
            <div role="status" className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-divider/70 bg-track px-3 py-1.5 text-small text-pn-muted">
              <span className="min-w-0">{notice.message}</span>
              {notice.row && <Button action="open" onClick={() => port.inspect(notice.row!)}>{t('standalone.view')}</Button>}
            </div>
          )}
          {narrowed && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {filters.priority && <Badge>{taskPriorityLabel(filters.priority)}</Badge>}
              {filters.date && <Badge>{t(dateLabels[filters.date])}</Badge>}
              {filters.search && <Badge><span dir="auto" className="min-w-0 truncate">{filters.search}</span></Badge>}
              {results.inAll > count && active !== 'all' && active !== 'completed' && (
                <Button action="open" onClick={() => select('all')}>{t('standalone.outside', { count: results.inAll })}</Button>
              )}
              <Button icon={<ArrowLeft />} onClick={() => filter({ includeDone: filters.includeDone })}>
                {t('common:palette.commands.clearFilters')}
              </Button>
            </div>
          )}
          {!results.selected.length && !sections.length && !emptySources.length ? (
            <EmptyState title={empty} icon={<PILLAR_GLYPHS.tasks aria-hidden="true" />} />
          ) : (
            <SearchHighlights query={filters.search ?? ''}>
              <TaskRows port={port} rows={results.selected} isLive={isLiveTask} layout={layout} limit={reveal.visible} today={today} view={active}
                quickMoveTarget={quickMoveTarget} editSection={editSection} setExpanded={setExpanded}
                onOpenTaskTab={onOpenTaskTab} boardKinds={index.boardKinds}
                onReorder={results.sort && !filters.search && port.writable && !group?.locked ? () => {
                  if (results.sort !== 'manual') filtering.update({ ...prefs, [sortKey]: 'manual' });
                } : undefined}
                open={open} toggle={toggle} change={change} link={(target, row) => {
                  focus.current = row.key;
                  remember();
                  onLink(target, row.owner.id);
                }} overdue={filters.date === 'overdue'} />
              {emptySources.length > 0 && (active === 'boards' || active === 'legacy') && (
                <ul data-tasks-empty-sources="" className="min-w-0">
                  {emptySources.map(doc => (
                    <li key={doc.id}>
                      <SourceHeading owner={doc} title={deriveDisplayTitle(doc)} count={0}
                        kind={index.boardKinds.get(doc.id)} view={active} port={port} onOpenTaskTab={onOpenTaskTab} />
                    </li>
                  ))}
                </ul>
              )}
            </SearchHighlights>
          )}
          {reveal.reserved > 0 && <div aria-hidden="true" style={{ height: reveal.reserved }} />}
        </div>
      {(current || external || (selected?.type === 'taskGroup' && port.gated(selected))) && (
        <TaskDetail key={current?.key ?? external?.id ?? selected?.id} port={port} owner={current?.owner ?? external ?? selected!}
          row={current ?? undefined} groups={index.groups} today={today} steps={!!detail?.stepsFor || port.intent === 'steps'}
          onClose={close} onOpenSource={row => { remember(); close(); onOpenSource(row); }}
          onOpenTab={row => open(row, 'tab')}
          onChange={field => current && change(current, field)}
          onCompleted={completed} onSaved={() => { close(); setNotice(null); }} />
      )}
    </div>
  );
}
