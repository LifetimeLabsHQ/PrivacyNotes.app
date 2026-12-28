import { taskFailure } from './taskError';
import { lazyModal } from '../chunkLoad';
import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import type { View } from '../views';
import type { TaskPort } from '../notesView/useStandalone';
import type { useTaskActions } from '../notesView/useTaskActions';
import { TaskListHeader, TaskNewDropdown } from '../TasksList';
import { setPillarPrefs } from '../listPrefs';
import { ListFilterChips } from '../ListFilterChips';
import { ArrowLeft, ArrowRight, CaretLeft, DotsThree, PILLAR_GLYPHS } from '../icons';
import { NewButtonDock, type NewMenuOption } from '../NewButton';
import { Badge, Button, EmptyState, IconButton, ListPaneHeader } from '../ui';
import { useAndroidPaneBack } from '../androidBack';
import { useEscapeToClose } from '../useEscapeToClose';
import { useToday } from '../ListGroupHeader';
import { useProgressiveReveal } from '../useProgressiveReveal';
import { formatDay } from '../intlFormat';
import { isDemoMode } from '../demo';
import { taskPriorityLabel } from '../taskPrioritySyntax';
import { dateLabels, filterTasks, taskViews, type TaskFilters, type TaskRow, type TaskView } from './taskViews';
import { TaskNavigation, TaskFilterButton, useTaskLabels } from './TaskNavigation';
import { TaskComposer } from './TaskComposer';
import { SearchHighlights } from '../search/Highlights';
import { useIsTouchDevice } from '../useIsMobile';
import { TaskRows, taskLayout } from './TaskRows';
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
  onOpenSource: (source: TaskRow) => void;
  onOpenTaskTab: (owner: LocalNote, task?: TaskRow['task']) => void;
  onDocument: (board?: boolean | 'kanban' | 'matrix') => void;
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

type Notice = { message: string; row?: LocalNote };

export default function TaskWorkspace({ port, owners, selected, actions, onView, onDocument, onLink, onOpenSource, onOpenTaskTab,
  phone, chromeHidden, tabs, newTabButton, divider, input, search, folder, inScope, gatedKey, templateOptions }: Props) {
  const { t } = useTranslation(['shell', 'notes', 'common']);
  const { controls, settings } = port;
  const { listPrefs: prefs, userSettings } = settings;
  const { selectedTag, selectedFolder, setSelectedTag, setSelectedFolder, setDrawerOpen } = controls;
  const today = useToday();
  const index = useMemo(() => {
    const scope = selectedTag || selectedFolder ? owners.filter(n => n.type === 'taskGroup' || inScope(n)) : owners;
    const gated = new Set(gatedKey.split(' '));
    return taskViews(scope, n => gated.has(n.id), today, prefs);
  }, [owners, gatedKey, today, prefs, selectedTag, selectedFolder, inScope]);
  const label = useTaskLabels(index);
  const [view, setView] = useState<TaskView>(() => port.place?.view ??
    (isDemoMode() ? 'today' : index.rows.length || index.groups.size ? 'all' : 'inbox'));
  const [filters, setFilters] = useState<TaskFilters>(() => port.place?.filters ?? { includeDone: settings.showDoneTasks });
  const { setPage } = port;
  const lists = port.page === 'lists';
  const [groupEdit, setGroupEdit] = useState<'new' | LocalNote | null>(null);
  const [detail, setDetail] = useState<{ key: string; steps?: boolean } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const focus = useRef(port.place?.focus);
  const restore = useRef(port.place);
  const back = useRef<TaskView[]>([]);
  const forward = useRef<TaskView[]>([]);
  const title = label(view);
  const active = title ? view : 'all';
  const group = active.startsWith('group/') ? index.groups.get(active.slice(6)) : undefined;
  const source = active.startsWith('document/') ? index.sources.get(active.slice(9)) : undefined;
  const results = useMemo(() => filterTasks(index.rows, active, filters), [index, active, filters]);
  const touch = useIsTouchDevice();
  const layout = useMemo(() => taskLayout(results.selected, active, touch), [results.selected, active, touch]);
  const reveal = useProgressiveReveal(() => port.place?.count, layout.heights);
  const current = detail ? index.rows.find(r => r.key === detail.key) :
    selected && index.rows.find(r => r.owner.id === selected.id && !r.task.standalone?.history);
  const external = selected?.type === 'taskItem' && !current ? selected : undefined;
  const edit = port.intent === 'list' ? 'new' : groupEdit;
  const showingLists = (phone || chromeHidden) && lists;
  const pane = useRef<HTMLDivElement>(null);

  function remember() {
    port.remember({ view: active, filters, focus: focus.current, top: list.current?.scrollTop ?? 0, count: reveal.visible });
  }
  const resetReveal = reveal.reset;
  const reset = useCallback(() => {
    focus.current = undefined;
    resetReveal();
    if (list.current) list.current.scrollTop = 0;
  }, [resetReveal]);
  function showLists() {
    remember();
    setPage('lists');
  }
  const returningToRows = useRef(false);
  function hideLists() {
    returningToRows.current = true;
    setPage('rows');
  }
  const select = useCallback((next: TaskView, push = true) => {
    if (next !== active) {
      if (push) { back.current.push(active); forward.current.length = 0; }
      reset();
      setView(next);
    }
    setPage('rows');
    setDetail(null);
    setNotice(null);
    if (selected) port.close();
  }, [active, reset, selected, port, setPage]);
  function history(from: TaskView[], to: TaskView[]) {
    const next = from.pop();
    if (next) { to.push(active); select(next, false); }
  }
  function filter(next: TaskFilters) {
    reset();
    setFilters(next);
  }
  const filtering = { facets: results.facets, filters, set: filter, prefs, update: (next: typeof prefs) =>
    settings.handleListPrefsChange(setPillarPrefs(userSettings.listPrefs, 'tasks', next)) };

  useLayoutEffect(() => {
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
  }, [selected, index.groups, port, lists, active, detail, input, select, setPage]);
  useEscapeToClose(hideLists, showingLists && (phone ? 'keyboard' : true));
  useAndroidPaneBack(() => {
    if (current || external || edit) return true;
    if (filters.search && (showingLists || !phone)) {
      filter({ ...filters, search: '' });
      return true;
    }
    if (!phone || showingLists) return false;
    showLists();
    return true;
  });
  const open = (row: TaskRow, mode?: 'tab' | 'steps') => {
    focus.current = row.key;
    remember();
    if (mode === 'tab') {
      if (row.task.standalone) onOpenTaskTab(row.owner);
      else onOpenTaskTab(row.owner, row.task);
      return;
    }
    setDetail({ key: row.key, steps: mode === 'steps' });
  };
  function close() {
    returningToRows.current = true;
    setDetail(null);
    if (selected || port.intent) port.close();
  }
  function created(row: LocalNote, list: string) {
    setNotice({ message: t('quickAdd.added', { title: list }), row });
  }
  async function mutate(row: TaskRow, action: TaskAction) {
    try {
      await port.change([row.owner], action);
      setNotice(null);
    } catch (error) { setNotice({ message: taskFailure(error, t) }); }
  }
  async function toggle(task: TaskToggle, checked: boolean) {
    if (!task.standalone) return actions.handleToggleTask(task, checked);
    const row = index.rows.find(r => r.owner.id === task.noteId && r.task.lineIdx === task.lineIdx &&
      r.task.standalone?.revision === task.standalone?.revision);
    if (!row) { setNotice({ message: t('standalone.changed') }); return; }
    const d = standaloneOf(row.owner);
    if (checked && d.kind === 'task' && d.value.steps?.some(s => !s.checked)) return open(row, 'steps');
    await mutate(row, { kind: checked ? 'complete' : 'reopen' });
  }
  function change(row: TaskRow, field: FieldChange) {
    if (row.task.standalone) void mutate(row, { kind: 'edit', ...field });
    else if ('priority' in field) void actions.handleSetTaskPriority(row.task, field.priority);
    else void actions.handleSetTaskReminder(row.task, field.reminder);
  }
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
  const count = results.selected.length;
  const { setVisibleTasks } = port;
  useLayoutEffect(() => {
    setVisibleTasks(count);
    return () => setVisibleTasks(undefined);
  }, [count, setVisibleTasks]);
  const narrowed = !!(filters.search || filters.date || filters.priority || filters.hideBoards);
  const empty = narrowed ? t('standalone.noMatches') : active === 'completed' ? t('standalone.emptyDone') :
    active === 'scheduled' ? t('standalone.emptySchedule') : t('standalone.nothing');
  return (
    <>
      {(!phone && !chromeHidden || showingLists) ? (
        <aside data-drawer-swipe="" data-pane="list" className="pn-list-panel flex w-full md:w-[var(--pn-list-render)] min-h-0 shrink-0 flex-col bg-surface-1">
          <TaskNavigation {...filtering} current={active} index={index} port={port} select={select} onOpenTaskTab={onOpenTaskTab}
            header={header} filterChips={chips} search={search} create={create} archive={() => {
              if (phone) setPage('archive');
              onView('archive');
            }} />
          {showingLists && (
            <div className="shrink-0 border-t border-divider bg-surface-1 px-4 py-2.5">
              <Button action="back" className="w-full justify-center" onClick={hideLists}>{t('standalone.backToTasks')}</Button>
            </div>
          )}
        </aside>
      ) : dock.docked && dock.slot ? (
        <TaskNewDropdown {...newProps} />
      ) : null}
      {!phone && divider}
      <main data-pane="editor" data-tasks-root="" data-tasks-access={port.writable ? 'writer' : 'reader'} data-tasks-view={active} ref={pane}
        className={'pn-editor-pane min-h-0 min-w-0 flex-1 flex-col bg-surface-2 relative ' + (showingLists ? 'hidden' : 'flex')}>
        {tabs}
        <ListPaneHeader
          leading={(
            <>
              {phone || chromeHidden ? (
                <IconButton label={t('calendar.kinds.task')} data-tasks-show-lists="" onClick={showLists}><CaretLeft /></IconButton>
              ) : (
                <>
                  <IconButton label={t('common:actions.back')} disabled={!back.current.length} onClick={() => history(back.current, forward.current)}><ArrowLeft /></IconButton>
                  <IconButton label={t('common:actions.next')} disabled={!forward.current.length} onClick={() => history(forward.current, back.current)}><ArrowRight /></IconButton>
                </>
              )}
              <h1 className="min-w-0 truncate text-title font-semibold text-pn md:text-heading" dir="auto">{label(active)}</h1>
              <span className="shrink-0 rounded-full bg-track px-2 py-0.5 text-meta font-medium text-pn-muted tabular-nums" data-tasks-results="">{count}</span>
            </>
          )}
          trailing={(
            <>
              {active === 'today' && !phone && <span className="text-small text-pn-muted">{formatDay(today, 'weekdayDate')}</span>}
              {newTabButton}
              <TaskFilterButton {...filtering} />
              {(group || source) && (
                <IconButton label={group ? t('standalone.moreOptions') : t('tasksList.openSourceNote')} data-tasks-list-options=""
                  onClick={() => group ? setGroupEdit(group) : port.inspect(source!)}><DotsThree /></IconButton>
              )}
            </>
          )}
        />
        <div data-tasks-scroll="" className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pb-12 pt-3 md:px-[max(2rem,calc((100%-52rem)/2))]" ref={list}
          onFocusCapture={e => { focus.current = e.target.closest<HTMLElement>('[data-tasks-row]')?.dataset.tasksRow; remember(); }}
          onScroll={e => { reveal.onScroll(e.currentTarget, count); remember(); }}>
          <TaskComposer port={port} group={group} document={source} inToday={active === 'today'} today={today} input={input} onCreated={created} />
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
              {filters.search && <Badge>{filters.search}</Badge>}
              {results.inAll > count && active !== 'all' && active !== 'completed' && (
                <Button action="open" onClick={() => select('all')}>{t('standalone.outside', { count: results.inAll })}</Button>
              )}
              <Button icon={<ArrowLeft />} onClick={() => filter({ includeDone: filters.includeDone })}>
                {t('common:palette.commands.clearFilters')}
              </Button>
            </div>
          )}
          {!count ? (
            <EmptyState title={empty} icon={<PILLAR_GLYPHS.tasks aria-hidden="true" />} />
          ) : (
            <SearchHighlights query={filters.search ?? ''}>
              <TaskRows port={port} rows={results.selected} layout={layout} limit={reveal.visible} today={today} view={active}
                open={open} toggle={toggle} change={change} link={(target, row) => {
                  focus.current = row.key;
                  remember();
                  onLink(target, row.owner.id);
                }} overdue={filters.date === 'overdue'} />
            </SearchHighlights>
          )}
          {reveal.reserved > 0 && <div aria-hidden="true" style={{ height: reveal.reserved }} />}
        </div>
      </main>
      {edit && (edit === 'new' || (!port.gated(edit) && index.groups.has(edit.id))) && (
        <GroupEditor port={port} group={edit === 'new' ? null : edit} onClose={() => { setGroupEdit(null); port.clear(); }}
          onSaved={next => {
            setGroupEdit(null);
            port.clear();
            select(next.trashed ? 'inbox' : `group/${next.id}`);
          }} />
      )}
      {(current || external || (selected?.type === 'taskGroup' && port.gated(selected))) && (
        <TaskDetail key={current?.key ?? selected?.id} port={port} owner={current?.owner ?? selected!}
          row={current ?? undefined} groups={index.groups} today={today} steps={!!detail?.steps || port.intent === 'steps'}
          onClose={close} onOpenSource={row => { remember(); close(); onOpenSource(row); }}
          onOpenTab={row => open(row, 'tab')}
          onChange={field => current && change(current, field)}
          onSaved={() => { close(); setNotice(null); }} />
      )}
    </>
  );
}
