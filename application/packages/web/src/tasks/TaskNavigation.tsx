import { TOUCH_ROW } from '../touchTarget';
import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { dateLabels } from './taskViews';
import { useTranslation } from 'react-i18next';
import { Archive, CalendarBlank, CalendarDots, CaretDown, CaretRight, Check, CheckCircle, CheckSquare,
  CheckFat, Flag, FunnelSimple, Kanban, ListChecks, NotePencil, PencilSimpleSlash, Plus, Shield, Tray } from '../icons';
import { IconButton, ListPaneHeader, ListSearchRow, SETTINGS_EYEBROW } from '../ui';
import { ListSearchInput } from '../ListSearchInput';
import { ActionItem, Group, OptionsMenu, ToggleItem } from '../OptionsMenu';
import { deriveDisplayTitle } from '../notesViewUtils';
import { tabGestures } from '../listItem';
import type { LocalNote } from '../db';
import type { ListPrefs } from '../listPrefs';
import type { TaskFilters, TaskView, taskViews } from './taskViews';
import type { TaskPort } from '../notesView/useStandalone';
import { taskPriorityLabel } from '../taskPrioritySyntax';
import { useProgressiveReveal } from '../useProgressiveReveal';

type Index = ReturnType<typeof taskViews>;
type Navigation = {
  index: Index;
  port: TaskPort;
  current: TaskView;
  select: (view: TaskView) => void;
  onOpenTaskTab: (owner: LocalNote) => void;
  header: ReactNode;
  filterChips: ReactNode;
  search: RefObject<HTMLInputElement | null>;
  archive: () => void;
  create: () => void;
};
export type Filtering = {
  facets: Map<number | string, number>;
  filters: TaskFilters;
  set: (next: TaskFilters) => void;
  prefs: ListPrefs;
  update: (prefs: ListPrefs) => void;
};

export function useTaskLabels(index: Index) {
  const { t } = useTranslation(['shell', 'notes', 'editor']);
  const labels: Record<string, string> = {
    all: t('tasksList.allTasks'), today: t('backfillPopover.today'), scheduled: t('standalone.scheduled'),
    completed: t('editor:completedTasks.title'), inbox: t('standalone.inbox'),
    boards: t('standalone.boards'), legacy: t('standalone.legacy'), notes: t('standalone.notes'),
  };
  return (view: TaskView) => {
    if (view.startsWith('group/')) return index.groups.get(view.slice(6))?.title;
    if (view.startsWith('document/')) {
      const source = index.sources.get(view.slice(9));
      return source && deriveDisplayTitle(source);
    }
    return labels[view];
  };
}

export function TaskFilterButton({ facets, filters, set, prefs, update }: Filtering) {
  const { t } = useTranslation(['shell', 'notes', 'editor', 'common', 'trackers']);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement | null>(null);
  const value = (k: string | number, selected: boolean) => (
    <span className="inline-flex items-center gap-1 tabular-nums">{selected && <Check />}{facets.get(k) ?? 0}</span>
  );
  const active = !!(filters.includeDone || filters.date || filters.priority || filters.hideBoards);
  return (
    <>
      <IconButton label={t('notes:search.filters')} ref={ref} data-tasks-filter="" position="below-end" active={active}
        aria-expanded={open} onClick={() => setOpen(!open)}><FunnelSimple /></IconButton>
      {open && (
        <OptionsMenu label={t('notes:search.filters')} anchorRef={ref} view="filters" picker="filter" onClose={() => setOpen(false)}>
          <Group>
            <ToggleItem label={t('standalone.includeDone')} icon={<CheckCircle />} checked={!!filters.includeDone}
              onClick={() => set({ ...filters, includeDone: !filters.includeDone })} />
            <ToggleItem label={t('standalone.boards')} icon={<Kanban />} checked={!filters.hideBoards}
              onClick={() => set({ ...filters, hideBoards: !filters.hideBoards })} />
          </Group>
          <Group>
            {([1, 2, 3] as const).map(p => (
              <ActionItem key={p} taskChoice={'p' + p} label={taskPriorityLabel(p)} icon={<Flag />} value={value(p, filters.priority === p)}
                onClick={() => set({ ...filters, priority: filters.priority === p ? undefined : p })} />
            ))}
          </Group>
          <Group>
            {(['overdue', 'active', 'upcoming', 'undated'] as const).map(date => (
              <ActionItem key={date} taskChoice={date} label={t(dateLabels[date])} icon={<CalendarBlank />} value={value(date, filters.date === date)}
                onClick={() => set({ ...filters, date: filters.date === date ? undefined : date })} />
            ))}
          </Group>
          <Group>
            <ToggleItem label={t('tasksList.tasksFromOtherItems')} icon={<NotePencil />} checked={prefs.showNoteTasks}
              onClick={() => update({ ...prefs, showNoteTasks: !prefs.showNoteTasks })} />
            <ToggleItem label={t('notes:noteRow.readOnly')} icon={<PencilSimpleSlash />} checked={prefs.showLocked}
              onClick={() => update({ ...prefs, showLocked: !prefs.showLocked })} />
            <ToggleItem label={t('tagsRail.sectionProtected')} icon={<Shield />} checked={prefs.showProtected}
              onClick={() => update({ ...prefs, showProtected: !prefs.showProtected })} />
          </Group>
          {active && <ActionItem label={t('common:palette.commands.clearFilters')} icon={<FunnelSimple />}
            onClick={() => { set({ search: filters.search }); setOpen(false); }} />}
        </OptionsMenu>
      )}
    </>
  );
}

export function TaskNavigation({ current, index, select, onOpenTaskTab, port, header, filterChips, search, archive, create, ...filter }: Navigation & Filtering) {
  const { t } = useTranslation('shell');
  const [showLists, setShowLists] = useState(true);
  const [showSources, setShowSources] = useState(current.startsWith('document/'));
  const label = useTaskLabels(index);
  const reveal = useProgressiveReveal();
  const documents = [...index.sources.keys()];
  const lists = [...index.groups.values()].sort((a, b) => a.title.localeCompare(b.title));
  const row = (view: TaskView, icon: ReactNode, source?: LocalNote) => {
    const active = view === current;
    const count = index.counts.get(view) ?? 0;
    return (
      <button key={view} type="button" data-tasks-nav={view} onClick={() => select(view)} aria-current={active ? 'page' : undefined}
        {...source && tabGestures(() => () => onOpenTaskTab(source))}
        className={TOUCH_ROW + ' flex w-full min-w-0 items-center gap-2.5 border-s-2 px-4 py-2.5 text-start text-body transition ' +
          (active ? 'border-accent bg-accent/10 text-pn' : 'border-transparent text-pn hover:bg-pn/5')}>
        <span aria-hidden="true" className={active ? 'text-accent' : 'text-pn-muted'}>{icon}</span>
        <span className="flex-1 truncate" dir="auto">{label(view)}</span>
        {count > 0 && <span data-tasks-count={view} className={'shrink-0 text-small tabular-nums ' + (active ? 'text-pn' : 'text-pn-muted')}>{count}</span>}
      </button>
    );
  };
  function heading(name: string, open: boolean, toggle: () => void, action?: ReactNode) {
    const Glyph = open ? CaretDown : CaretRight;
    return (
      <div className="mt-4 flex shrink-0 items-center gap-1 ps-4 pe-2">
        <button type="button" className={TOUCH_ROW + ' flex min-w-0 flex-1 items-center gap-1.5 py-2 text-start ' + SETTINGS_EYEBROW + ' !text-pn-muted'}
          onClick={toggle} aria-expanded={open}>
          <Glyph aria-hidden="true" className="shrink-0" /><span className="truncate">{name}</span>
        </button>
        {action}
      </div>
    );
  }
  return (
    <>
      <ListPaneHeader>{header}</ListPaneHeader>
      {filterChips}
      <ListSearchRow>
        <ListSearchInput inputRef={search} value={filter.filters.search ?? ''} onChange={value => filter.set({ ...filter.filters, search: value })}
          placeholder={t('tasksList.searchPlaceholder')} />
      </ListSearchRow>
      <nav data-tasks-lists="" aria-label={t('calendar.kinds.task')} className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-2"
        onScroll={e => reveal.onScroll(e.currentTarget, Math.max(documents.length, lists.length))}>
        {row('today', <CalendarBlank />)}
        {row('scheduled', <CalendarDots />)}
        {row('all', <CheckFat />)}
        {row('completed', <CheckCircle />)}
        {heading(t('standalone.myLists'), showLists, () => setShowLists(!showLists), port.writable && (
          <IconButton label={t('standalone.newList')} data-tasks-new-list="" onClick={create}><Plus /></IconButton>
        ))}
        {showLists && (
          <>
            {row('inbox', <Tray />)}
            {lists.slice(0, reveal.visible).map(n => row(`group/${n.id}`, <ListChecks />))}
          </>
        )}
        <h3 className={'mt-5 mb-1 px-4 ' + SETTINGS_EYEBROW + ' !text-pn-muted'}>{t('standalone.sources')}</h3>
        {row('boards', <Kanban />)}
        {row('legacy', <CheckSquare />)}
        {row('notes', <NotePencil />)}
        <button type="button" data-tasks-browse="" className={TOUCH_ROW + ' flex w-full min-w-0 items-center gap-2.5 border-s-2 border-transparent px-4 py-2.5 text-start text-body text-pn transition hover:bg-pn/5'}
          onClick={port.browse}>
          <ListChecks aria-hidden="true" className="shrink-0 text-pn-muted" />
          <span className="flex-1 truncate">{t('standalone.browse')}</span><CaretRight aria-hidden="true" className="shrink-0 text-pn-muted" />
        </button>
        {documents.length > 0 && heading(t('tasksList.itemsWithTasks'), showSources, () => setShowSources(!showSources))}
        {showSources && documents.slice(0, reveal.visible).map(id => row(`document/${id}`, <NotePencil />, index.sources.get(id)))}
        <div className="mt-2 border-t border-divider pt-2">
          <button type="button" onClick={archive}
            className={TOUCH_ROW + ' flex w-full min-w-0 items-center gap-2.5 border-s-2 border-transparent px-4 py-2.5 text-start text-body text-pn transition hover:bg-pn/5'}>
            <Archive aria-hidden="true" className="shrink-0 text-pn-muted" />
            <span className="flex-1 truncate">{t('tagsRail.archive')}</span>
          </button>
        </div>
      </nav>
    </>
  );
}
