import { TOUCH_ROW } from '../touchTarget';
import { useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { dateLabels } from './taskViews';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Columns, iconOpenInTab, NEW_GLYPHS, PencilSimple, Archive, CalendarBlank, CalendarDots, CaretDown, CaretRight, Check, CheckCircle, CheckSquare,
  CheckFat, Flag, FunnelSimple, Kanban, ListChecks, NotePencil, PencilSimpleSlash, Plus, Shield, SortAscending, SortDescending, Tray } from '../icons';
import { Button, IconButton, ListPaneHeader, ListSearchRow, SETTINGS_EYEBROW, SettingsSegmented } from '../ui';
import { useShortList } from '../itemList';
import { ListSearchInput } from '../ListSearchInput';
import { ActionItem, Group, OptionsMenu, ToggleItem } from '../OptionsMenu';
import { deriveDisplayTitle } from '../notesViewUtils';
import { tabGestures } from '../listItem';
import { taskViewTabId } from '../notesView/tabTargets';
import type { ContextMenuItem } from '../ContextMenu';
import type { LocalNote } from '../db';
import type { ListPrefs, TaskSort } from '../listPrefs';
import type { TaskFilters, TaskView, taskViews } from './taskViews';
import type { TaskPort } from '../notesView/useStandalone';
import { taskPriorityLabel } from '../taskPrioritySyntax';
import { useProgressiveReveal } from '../useProgressiveReveal';
import { useIsTouchDevice } from '../useIsMobile';

type Index = ReturnType<typeof taskViews>;
type Navigation = {
  index: Index;
  port: TaskPort;
  current: TaskView;
  openDocumentId?: string | null;
  select: (view: TaskView) => void;
  onOpenTaskTab: (owner: LocalNote) => void;
  onOpenViewTab?: (id: string) => void;
  onOpenTaskSplit?: (view: TaskView) => void;
  splitOther?: TaskView;
  onContextMenu?: (event: React.MouseEvent, items: ContextMenuItem[]) => void;
  editGroup?: (group: LocalNote) => void;
  header: ReactNode;
  filterChips: ReactNode;
  backToTasks?: () => void;
  search: RefObject<HTMLInputElement | null>;
  archive: () => void;
  create: () => void;
  createBoard?: () => void;
};
export type Filtering = {
  facets: Map<number | string, number>;
  filters: TaskFilters;
  set: (next: TaskFilters) => void;
  defaultIncludeDone?: boolean;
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

export function TaskSortButton({ sort, onChange }: { sort: TaskSort; onChange: (next: TaskSort) => void }) {
  const { t } = useTranslation('shell');
  const [openedBy, setOpenedBy] = useState<'keyboard' | 'pointer' | null>(null);
  const ref = useRef<HTMLButtonElement>(null);
  const label = t('listPrefs.sortBy');
  const options = [
    { value: 'due', label: t('taskReminder.dueDate') },
    { value: 'edited', label: t('vaultItem.lastEdited') },
    { value: 'manual', label: t('importExport:shell.tabManual') },
  ] as const;
  function close() {
    setOpenedBy(null);
    ref.current?.focus({ preventScroll: true });
  }
  return (
    <>
      <IconButton label={t('tasksList.sortOptions')} ref={ref} data-tasks-sort="" position="below-end"
        aria-haspopup="dialog" aria-expanded={!!openedBy}
        onClick={e => setOpenedBy(openedBy ? null : e.detail === 0 ? 'keyboard' : 'pointer')}>
        {sort === 'due' ? <SortAscending /> : <SortDescending />}
      </IconButton>
      {openedBy && (
        <OptionsMenu label={label} anchorRef={ref} view="sort" picker="sort" className="w-max"
          focusPressed={openedBy === 'keyboard'} onClose={close}>
          <div className="grid p-2">
            <SettingsSegmented label={label} value={sort} options={options}
              className="max-w-full [&>button]:grow [&>button]:max-w-full [&>button]:[overflow-wrap:anywhere]"
              onChange={next => { onChange(next); close(); }} />
          </div>
        </OptionsMenu>
      )}
    </>
  );
}

export function TaskFilterButton({ facets, filters, set, defaultIncludeDone = false, prefs, update }: Filtering) {
  const { t } = useTranslation(['shell', 'notes', 'editor', 'common', 'trackers']);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement | null>(null);
  const value = (k: string | number, selected: boolean) => (
    <span className="inline-flex items-center gap-1 tabular-nums">{selected && <Check />}{facets.get(k) ?? 0}</span>
  );
  const includeDone = filters.includeDone ?? defaultIncludeDone;
  const active = !!((filters.includeDone !== undefined && filters.includeDone !== defaultIncludeDone) || filters.date || filters.priority || filters.hideBoards);
  return (
    <>
      <IconButton label={t('notes:search.filters')} ref={ref} data-tasks-filter="" position="below-end" active={active}
        aria-expanded={open} onClick={() => setOpen(!open)}><FunnelSimple /></IconButton>
      {open && (
        <OptionsMenu label={t('notes:search.filters')} anchorRef={ref} view="filters" picker="filter" onClose={() => setOpen(false)}>
          <Group>
            <ToggleItem label={t('standalone.includeDone')} icon={<CheckCircle />} checked={includeDone}
              onClick={() => set({ ...filters, includeDone: !includeDone })} />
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

export function TaskNavigation({ current, openDocumentId, index, select, onOpenTaskTab, onOpenViewTab, onOpenTaskSplit, splitOther, onContextMenu, editGroup,
  port, header, filterChips, search, backToTasks, archive, create, createBoard, filters, set }: Navigation & Pick<Filtering, 'filters' | 'set'> & Partial<Filtering>) {
  const { t } = useTranslation('shell');
  const short = useShortList();
  const [showLists, setShowLists] = useState(true);
  const [showBoards, setShowBoards] = useState(true);
  const [showSources, setShowSources] = useState(current.startsWith('document/'));
  const label = useTaskLabels(index);
  const documents = [...index.sources.keys()];
  const lists = [...index.groups.values()].sort((a, b) => a.title.localeCompare(b.title));
  const boards = [...index.boards.values()].sort((a, b) => deriveDisplayTitle(a).localeCompare(deriveDisplayTitle(b)));
  const listCount = showLists ? lists.length : 0;
  const boardCount = showBoards ? boards.length : 0;
  const total = listCount + boardCount + (showSources ? documents.length : 0);
  const rowHeight = useIsTouchDevice() ? 44 : 41;
  const heights = useMemo(() => Float64Array.from({ length: total }, (_, i) => (total - i) * rowHeight), [total, rowHeight]);
  const reveal = useProgressiveReveal(undefined, heights);
  // Keep each section's heading and the Archive button below its missing rows.
  const listGap = Math.max(0, listCount - reveal.visible) * rowHeight;
  const afterLists = Math.max(0, reveal.visible - listCount);
  const boardGap = Math.max(0, boardCount - afterLists) * rowHeight;
  const sourceGap = reveal.reserved - listGap - boardGap;
  const boardIcon = (id: string) => index.boardKinds.get(id) === 'matrix' ? <NEW_GLYPHS.matrix /> : <Kanban />;
  const boardRow = (board: LocalNote) => {
    const active = openDocumentId === board.id;
    const count = index.counts.get('board/' + board.id) ?? 0;
    const openTab = () => onOpenTaskTab(board);
    function menu(event: React.MouseEvent) {
      if (!onContextMenu) return;
      onContextMenu(event, [{ label: t('contextMenu.openInTab'), icon: iconOpenInTab(), onSelect: openTab }]);
    }
    return (
      <button key={board.id} type="button" data-tasks-board={board.id} onClick={() => port.inspect(board)}
        aria-current={active ? 'page' : undefined}
        {...tabGestures(() => openTab)}
        onContextMenu={onContextMenu ? menu : undefined}
        className={TOUCH_ROW + ' flex w-full min-w-0 items-center gap-2.5 border-s-2 px-4 py-2.5 text-start text-body transition ' +
          (active ? 'border-accent bg-accent/10 text-pn' : 'border-transparent text-pn hover:bg-pn/5')}>
        <span aria-hidden="true" className={active ? 'text-accent' : 'text-pn-muted'}>{boardIcon(board.id)}</span>
        <span className="flex-1 truncate" dir="auto">{deriveDisplayTitle(board)}</span>
        {count > 0 && <span data-tasks-board-count={board.id} className={'shrink-0 text-small tabular-nums ' + (active ? 'text-pn' : 'text-pn-muted')}>{count}</span>}
      </button>
    );
  };
  const row = (view: TaskView, icon: ReactNode, source?: LocalNote) => {
    const active = !openDocumentId && view === current;
    const count = index.counts.get(view) ?? 0;
    const id = taskViewTabId(view);
    const openTab = source ? () => onOpenTaskTab(source) : id && onOpenViewTab ? () => onOpenViewTab(id) : undefined;
    function menu(event: React.MouseEvent) {
      if (!id || !onContextMenu) return;
      const items: ContextMenuItem[] = [];
      if (openTab) items.push({ label: t('contextMenu.openInTab'), icon: iconOpenInTab(), onSelect: openTab });
      if (onOpenTaskSplit && !active && view !== splitOther) items.push({ label: t('contextMenu.openSideBySide'), icon: <Columns />,
        onSelect: () => onOpenTaskSplit(view) });
      const group = view.startsWith('group/') && index.groups.get(view.slice(6));
      if (group && editGroup) items.push({ label: t('common:actions.edit'), icon: <PencilSimple />, onSelect: () => editGroup(group) });
      if (items.length) onContextMenu(event, items);
    }
    return (
      <button key={view} type="button" data-tasks-nav={view} onClick={() => select(view)} aria-current={active ? 'page' : undefined}
        {...openTab && tabGestures(() => openTab)}
        onContextMenu={id && onContextMenu ? menu : undefined}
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
      {!short && filterChips}
      <ListSearchRow>
        {short && backToTasks && <IconButton label={t('standalone.backToTasks')} onClick={backToTasks}><ArrowLeft /></IconButton>}
        <ListSearchInput inputRef={search} value={filters.search ?? ''} onChange={value => set({ ...filters, search: value })}
          placeholder={t('tasksList.searchPlaceholder')} />
      </ListSearchRow>
      <nav data-tasks-lists="" aria-label={t('calendar.kinds.task')} className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-2"
        onScroll={e => reveal.onScroll(e.currentTarget, total)}>
        {short && filterChips}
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
            {listGap > 0 && <div aria-hidden="true" style={{ height: listGap }} />}
          </>
        )}
        {boards.length > 0 && heading(t('standalone.myBoards'), showBoards, () => setShowBoards(!showBoards), port.writable && createBoard && (
          <IconButton label={t('contextMenu.newKanban')} data-tasks-new-board="" onClick={createBoard}><Plus /></IconButton>
        ))}
        {boards.length > 0 && showBoards && (
          <>
            {boards.slice(0, afterLists).map(boardRow)}
            {boardGap > 0 && <div aria-hidden="true" style={{ height: boardGap }} />}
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
        {showSources && documents.slice(0, Math.max(0, afterLists - boardCount)).map(id =>
          row(`document/${id}`, index.boardKinds.has(id) ? boardIcon(id) : <NotePencil />, index.sources.get(id)))}
        {sourceGap > 0 && <div aria-hidden="true" style={{ height: sourceGap }} />}
        <div className="mt-2 border-t border-divider pt-2">
          <button type="button" onClick={archive}
            className={TOUCH_ROW + ' flex w-full min-w-0 items-center gap-2.5 border-s-2 border-transparent px-4 py-2.5 text-start text-body text-pn transition hover:bg-pn/5'}>
            <Archive aria-hidden="true" className="shrink-0 text-pn-muted" />
            <span className="flex-1 truncate">{t('tagsRail.archive')}</span>
          </button>
        </div>
      </nav>
      {!short && backToTasks && (
        <div className="shrink-0 border-t border-divider bg-surface-1 px-4 py-2.5">
          <Button action="back" className="w-full justify-center" onClick={backToTasks}>{t('standalone.backToTasks')}</Button>
        </div>
      )}
    </>
  );
}
