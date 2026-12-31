import { taskFailure } from './taskError';
import { TOUCH_HIT_Y, TOUCH_TARGET } from '../touchTarget';
import { memo, useId, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { duePlan, rescheduleDue } from './taskReschedule';
import { ConfirmModal } from '../ConfirmModal';
import { ResultText } from '../search/Highlights';
import { ClampedTaskText } from './ClampedTaskText';
import { dateLabels, taskReorder, type TaskDrop } from './taskViews';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, ArrowDown, ArrowUp, CalendarBlank, CheckCircle, CheckSquare, Kanban, ListChecks, NEW_GLYPHS, NotePencil, PencilSimple, Tray } from '../icons';
import type { BoardType } from '../calloutKeywords';
import type { LocalNote } from '../db';
import { Badge, Button, ContextMenu, Disclosure, DRAG_SOURCE, DragGrip, DragPreview, DropLine, halfOf, IconButton,
  nearestRow, SETTINGS_EYEBROW, TaskCheckbox, TOUCH_HOLD_MS, useContextMenu, usePointerReorder } from '../ui';
import type { SpaceId } from '../spaces';
import type { TaskSection } from './standaloneFormat';
import type { CheckedTaskBehavior } from '../userSettings';
import { noteLinkDisplayText } from '../noteLinks';
import { ItemCounts, tabGestures } from '../listItem';
import { formatDay } from '../intlFormat';
import { taskDoneFullLabel } from '../taskReminderText';
import { useDeferredTaskToggle } from '../useDeferredTaskToggle';
import type { TaskPort } from '../notesView/useStandalone';
import type { TaskToggle } from './noteWrites';
import type { TaskRow, TaskView } from './taskViews';
import { generalItem, sameTaskRevision, standaloneOf } from './standaloneProjection';
import { TaskFields, TaskQuickActions, type FieldChange } from './TaskFields';

function readOnly(row: TaskRow, port: TaskPort) {
  return !!(row.owner.locked || row.task.standalone?.history ||
    (row.task.standalone && !port.writable));
}

export function canOpenTaskTab(row: TaskRow) {
  return !row.task.standalone?.history && generalItem(row.owner);
}

export function useSourceName() {
  const { t } = useTranslation(['shell', 'editor', 'trackers']);
  return function source(row: TaskRow) {
    if (row.restricted) return t('standalone.restricted');
    if (!row.task.standalone) return row.task.noteTitle;
    if (row.finished) return row.finished.groupTitle ?? t('standalone.inbox');
    return row.group?.title ?? t('standalone.inbox');
  };
}

function stepCount(row: TaskRow) {
  if (!row.task.standalone) return;
  const d = standaloneOf(row.owner);
  if (d.kind !== 'task') return;
  const steps = (row.finished ?? d.value).steps;
  return steps?.length ? steps.filter(s => s.checked).length + '/' + steps.length : undefined;
}

type RowGroup = { heading?: TaskSection; rows: TaskRow[]; open: boolean };

function rowGroups(rows: TaskRow[], named: TaskSection[], behavior: CheckedTaskBehavior, folded: Set<string>, doneOpen: boolean) {
  const first: RowGroup = { rows: [], open: true };
  if (!named.length && behavior !== 'group') return [{ rows, open: true }];
  const groups = new Map(named.map(heading => [heading.id, { heading, rows: [] as TaskRow[], open: !folded.has(heading.id) }]));
  const done: RowGroup = { rows: [], open: true };
  for (const row of rows) {
    const group = row.task.checked && behavior !== 'keep' ? done : groups.get(row.sectionId ?? '') ?? first;
    group.rows.push(row);
  }
  const result = [first, ...groups.values()];
  if (done.rows.length) {
    if (behavior === 'group') {
      done.heading = { id: 'completed', title: '' };
      done.open = doneOpen;
    }
    result.push(done);
  }
  return result;
}

export function taskLayout(selected: TaskRow[], view: TaskView, touch: boolean, named: TaskSection[],
  behavior: CheckedTaskBehavior, folded: Set<string>, doneOpen: boolean) {
  const groups = rowGroups(selected, named, behavior, folded, doneOpen);
  const rows = groups.length === 1 ? selected : groups.flatMap(g => g.open ? g.rows : []);
  function section(row: TaskRow) {
    if (view === 'today') return row.period;
    if (view === 'scheduled') return row.day;
    if (view === 'boards' || view === 'legacy' || view === 'notes') return row.owner.id;
    if (view === 'completed') return row.task.done?.day;
  }
  const sections = new Map<string, number>();
  const heights = new Float64Array(rows.length);
  let height = 0;
  rows.forEach((row, i) => {
    heights[i] = height;
    const id = section(row);
    if (id) {
      if (!sections.has(id)) height += 46;
      sections.set(id, (sections.get(id) ?? 0) + 1);
    }
    // A compact task row includes padding, a divider and 1-2 lines of text/chips.
    height += touch ? 65 : 53;
  });
  for (let i = 0; i < heights.length; i++) heights[i] = height - heights[i]!;
  return { section, sections, heights, groups };
}

type QuickMoveTarget = { label: string; groupId: string | null; side?: 'left' | 'right'; spaceId?: SpaceId };

export function SourceHeading({ owner, title, count, kind, view, port, onOpenTaskTab }: {
  owner: LocalNote;
  title: string;
  count: number;
  kind?: BoardType;
  view: 'boards' | 'legacy' | 'notes';
  port: TaskPort;
  onOpenTaskTab?: (owner: LocalNote) => void;
}) {
  const Icon = view === 'boards' ? (kind === 'matrix' ? NEW_GLYPHS.matrix : Kanban)
    : view === 'legacy' ? CheckSquare : NotePencil;
  const openTab = onOpenTaskTab ? () => onOpenTaskTab(owner) : undefined;
  return (
    <h3 data-tasks-section={owner.id} className={'mt-5 mb-1 flex min-w-0 items-center justify-between gap-2 border-b border-divider/60 pb-1 ' + SETTINGS_EYEBROW + ' !text-pn-muted'}>
      <button type="button" data-tasks-open-source={owner.id} aria-label={title}
        {...openTab && tabGestures(() => openTab)}
        onClick={() => port.inspect(owner)}
        className={'inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 text-start transition hover:text-accent focus-visible:text-accent ' + TOUCH_HIT_Y}>
        <Icon aria-hidden="true" className="shrink-0" />
        <span className="truncate" dir="auto"><ResultText text={title} /></span>
      </button>
      <span className="shrink-0 tabular-nums opacity-80">{count}</span>
    </h3>
  );
}

export function TaskRows({ port, rows, isLive, layout: { section, sections, groups }, limit, today, view, open, toggle, change,
  link, overdue, editSection, setExpanded, onReorder, quickMoveTarget, onOpenTaskTab, boardKinds }: {
  quickMoveTarget?: QuickMoveTarget;
  editSection?: (id: string) => void;
  setExpanded: (id: string, expanded: boolean) => void;
  onReorder?: () => void;
  port: TaskPort;
  rows: TaskRow[];
  isLive: (task: TaskRow['task']) => boolean;
  layout: ReturnType<typeof taskLayout>;
  limit: number;
  today: string;
  view: TaskView;
  open: (row: TaskRow, mode?: 'tab') => void;
  toggle: (task: TaskToggle, checked: boolean) => void | Promise<void>;
  change: (row: TaskRow, field: FieldChange) => void;
  link: (target: string, row: TaskRow) => void;
  overdue: boolean;
  onOpenTaskTab?: (owner: LocalNote) => void;
  boardKinds?: ReadonlyMap<string, BoardType>;
}) {
  const { t } = useTranslation(['shell', 'editor', 'trackers']);
  const blocked = new Set(rows.filter(row => readOnly(row, port)).map(row => row.task));
  // Filtering a row out of sight during the checkbox effect must not cancel its write.
  const { handleToggle, isPendingChecked, flushPending } = useDeferredTaskToggle(
    isLive, toggle, task => blocked.has(task),
  );
  const events = useRef({ open, change, link, handleToggle, flushPending });
  useLayoutEffect(() => { events.current = { open, change, link, handleToggle, flushPending }; });
  const [review, setReview] = useState<ReturnType<typeof duePlan>>();
  const [busy, setBusy] = useState(false);
  const plan = () => duePlan(rows, isPendingChecked, !!port.scope.access()?.paid, new Date());
  async function move(batch: ReturnType<typeof duePlan>) {
    if (busy) return;
    setBusy(true);
    try {
      const live = plan();
      if (batch.day !== today || batch.eligible.length !== live.eligible.length ||
        batch.eligible.some((row, i) => row.key !== live.eligible[i]?.key || !sameTaskRevision(row.owner, live.eligible[i]!.owner))) throw new Error();
      const { moves, before, skipped } = await rescheduleDue(port.scope, batch);
      await port.committed(moves.map(m => m.after), before);
      port.showMoves(moves, skipped);
    } catch (error) { port.toast(taskFailure(error, t)); }
    finally { setBusy(false); }
  }
  function requestMove() {
    const batch = plan();
    if (batch.past.length) setReview(batch);
    else void move(batch);
  }
  const root = useRef<HTMLUListElement>(null);
  const panel = useId();
  const menu = useContextMenu();
  const movable = new Set(onReorder && port.writable
    ? rows.filter(r => r.task.standalone && !r.task.checked && !blocked.has(r.task) && !isPendingChecked(r.task)) : []);
  async function reorder(key: string, target: TaskDrop) {
    if (!onReorder || busy) return;
    const plan = taskReorder([...movable], view, key, target);
    if (!plan) return;
    setBusy(true);
    try {
      await port.change(plan.owners, { kind: 'edit', actions: plan.actions });
      onReorder();
      if (target.side === 'section') setExpanded(target.id, true);
    } catch (error) { port.toast(taskFailure(error, t)); }
    finally { setBusy(false); }
  }
  const { drag, preview, pressProps, endedDrag } = usePointerReorder<TaskDrop>({
    enabled: movable.size > 0 && !busy, touchHoldMs: TOUCH_HOLD_MS,
    resolve(key, x, y) {
      const bounds = root.current?.getBoundingClientRect();
      if (bounds?.width && (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom)) return null;
      const el = nearestRow(root.current, x, y);
      const id = el?.dataset.reorderId;
      if (!el || !id || id === key) return null;
      return { id, side: el.hasAttribute('data-tasks-section') ? 'section' : halfOf(el, x, y) };
    },
    targetKey: target => target.id + target.side,
    onDrop: reorder,
  });
  function moveMenu(event: MouseEvent<HTMLButtonElement>, row: TaskRow) {
    if (endedDrag()) return;
    const box = event.currentTarget.getBoundingClientRect();
    const items = [...movable];
    const index = items.indexOf(row);
    const before = items[index - 1], after = items[index + 1];
    menu.open({ clientX: box.left, clientY: box.bottom, preventDefault: () => event.preventDefault(), stopPropagation: () => event.stopPropagation() }, [
      { label: t('editor:formatBar.moveUp'), icon: <ArrowUp />, disabled: !before,
        onSelect: () => before && void reorder(row.key, { id: before.key, side: 'before' }) },
      { label: t('editor:formatBar.moveDown'), icon: <ArrowDown />, disabled: !after,
        onSelect: () => after && void reorder(row.key, { id: after.key, side: 'after' }) },
    ], event.detail === 0);
  }
  const seen = new Set<string>();
  function entry(row: TaskRow) {
    const { task, key, period } = row;
    const draggable = movable.has(row);
    const target = drag?.target?.id === key ? drag.target : null;
    const group = section(row);
    const heading = group && !seen.has(group) ? view === 'today' && period ? t(dateLabels[period]) :
      view === 'scheduled' || view === 'completed' ? formatDay(group, 'weekdayDate') : task.noteTitle : '';
    if (group) seen.add(group);
    const checked = task.checked || isPendingChecked(task);
    return (
      <li key={key} data-reorder-id={draggable ? key : undefined}
        className={'group/drag relative flex items-start ' + (drag?.id === key ? DRAG_SOURCE : '')}>
        {target && <DropLine edge={target.side === 'before' ? 'top' : 'bottom'} />}
        {draggable && (
          <DragGrip variant="row" className="me-1 mt-2.5" data-tasks-drag-handle="" active={drag?.id === key}
            aria-label={t('standalone.reorderTask')} {...pressProps(key, { grip: true })} onClick={e => moveMenu(e, row)} />
        )}
        <div className="min-w-0 flex-1">
          {heading && group && (view === 'boards' || view === 'legacy' || view === 'notes' ? (
            <SourceHeading owner={row.owner} title={heading} count={sections.get(group) ?? 0}
              kind={boardKinds?.get(row.owner.id)} view={view} port={port} onOpenTaskTab={onOpenTaskTab} />
          ) : (
            <h3 data-tasks-section={group} className={'mt-5 mb-1 flex min-w-0 items-center justify-between gap-2 border-b border-divider/60 pb-1 ' + SETTINGS_EYEBROW +
              (period === 'overdue' && !checked && view !== 'completed' ? ' !text-danger' : ' !text-pn-muted')}>
              <span className="truncate" dir="auto">{heading === task.noteTitle ? <ResultText text={heading} /> : heading}</span>
              <span className="shrink-0 tabular-nums opacity-80">{sections.get(group)}</span>
            </h3>
          ))}
          <Entry quickMoveTarget={quickMoveTarget} row={row} checked={checked} view={view} today={today} port={port} events={events} />
        </div>
      </li>
    );
  }
  let remaining = limit;
  return (
    <ul ref={root} data-tasks-rows="" className="min-w-0">
      {overdue && port.writable && rows.some(r => !r.task.checked && r.period === 'overdue' && !readOnly(r, port)) && (
        <li className="mt-2 flex flex-wrap items-center justify-end gap-2">
          <Button icon={<CalendarBlank />} data-tasks-move-due="" disabled={busy} onClick={requestMove}>
            {t('taskReminder.moveAllToToday')}
          </Button>
          {review && review.past.every(r => !port.gated(r.owner)) && (
            <ConfirmModal title={t('standalone.dueReview')} confirmLabel={t('taskReminder.moveAllToToday')}
              onClose={() => setReview(undefined)} onConfirm={() => void move(review)}>
              <p>{t('standalone.duePast')}</p>
              <ul className="mt-2 max-h-[40vh] overflow-auto text-small text-pn">
                {review.past.map(r => <li key={r.key} dir="auto" className="break-words">{r.title}</li>)}
              </ul>
            </ConfirmModal>
          )}
        </li>
      )}
      {groups.map(({ heading, rows: items, open: expanded }) => {
        if (remaining < 0) return null;
        const entries = expanded && items.slice(0, remaining).map(entry);
        if (expanded) remaining -= items.length;
        if (!heading) return entries;
        const completed = heading.id === 'completed';
        const id = panel + heading.id;
        return (
          <li key={id} className="mt-3">
            <div className="relative flex items-center gap-2 border-b border-divider/60"
              data-tasks-section={heading.id} data-tasks-completed-group={completed ? '' : undefined}
              data-reorder-id={!completed && onReorder ? heading.id : undefined}>
              <Disclosure className="min-w-0 flex-1 [&>button]:max-w-full [&>button>span]:min-w-0"
                label={<span className="block truncate font-semibold" dir="auto">{completed ? t('editor:completedTasks.title') : heading.title}</span>}
                meta={<Badge>{items.length}</Badge>} controlsId={id} open={expanded} onOpenChange={next => setExpanded(heading.id, next)} />
              {!completed && editSection && (
                <IconButton label={t('common:actions.rename')} onClick={() => editSection(heading.id)}><PencilSimple /></IconButton>
              )}
              {drag?.target?.id === heading.id && <DropLine edge="bottom" />}
            </div>
            <ul id={id} hidden={!expanded}>{entries}</ul>
          </li>
        );
      })}
      <DragPreview active={!!drag} preview={preview}>
        <span className="truncate" dir="auto">{drag && rows.find(r => r.key === drag.id)?.title}</span>
      </DragPreview>
      <ContextMenu state={menu.state} onClose={menu.close} />
    </ul>
  );
}

type Events = Pick<Parameters<typeof TaskRows>[0], 'open' | 'change' | 'link'> &
  Pick<ReturnType<typeof useDeferredTaskToggle>, 'handleToggle' | 'flushPending'>;

// Growing the list should only mount the next page. Keep the rendered
// revision for a picker, but use the current navigation and scroll state.
const Entry = memo(function Entry({ row, checked, today, view, port, events, quickMoveTarget }: {
  quickMoveTarget?: QuickMoveTarget;
  row: TaskRow;
  checked: boolean;
  today: string;
  view: TaskView;
  port: TaskPort;
  events: RefObject<Events>;
}) {
  const { t } = useTranslation('shell');
  const sourceName = useSourceName();
  const source = sourceName(row);
  const { task, title, key, category } = row;
  const Icon = category === 'inbox' ? Tray :
    task.board ? Kanban : task.standalone ? ListChecks : NotePencil;
  const locked = readOnly(row, port);
  const steps = stepCount(row);
  const inspect = (mode?: 'tab') => { events.current.flushPending(task.noteId); events.current.open(row, mode); };
  const onOpenTab = canOpenTaskTab(row) && !(task.standalone && checked) ? () => inspect('tab') : undefined;
  const fieldChange = locked || checked ? undefined : (field: FieldChange) => events.current.change(row, field);
  const record = quickMoveTarget && task.standalone && !checked && !locked && !row.restricted && !row.group?.locked
    ? standaloneOf(row.owner) : undefined;
  const canMove = quickMoveTarget && record?.kind === 'task' && record.value.groupId !== quickMoveTarget.groupId &&
    (!quickMoveTarget.spaceId || quickMoveTarget.spaceId === record.value.spaceId);
  const showDone = !!(task.checked && task.done && (view === 'completed' || !task.standalone));
  const hasMeta = !!(task.priority || task.reminder || steps || task.files || task.pictures || task.links?.length || showDone);
  const sourceBtn = (alignEnd: boolean) => (
    <button type="button" {...tabGestures(() => onOpenTab)} onClick={() => inspect()} data-tasks-source="" aria-label={source}
      className={'inline-flex min-w-0 max-w-full items-center gap-1 text-start text-meta text-pn-muted transition hover:text-accent ' +
        (alignEnd ? 'md:ms-auto md:max-w-[40%]' : 'self-start md:ms-auto md:max-w-[40%] md:self-center')}>
      <Icon aria-hidden="true" className="shrink-0" />
      <span className="truncate" dir="auto"><ResultText text={source} /></span>
    </button>
  );
  return (
    <div className="group/task -mx-2 flex min-w-0 cursor-pointer items-start gap-2.5 rounded-md border-b border-divider/70 px-2 py-2.5 transition hover:bg-pn/[0.035] [@media(hover:none)]:gap-1.5"
      data-tasks-row={key} data-tasks-owner={task.noteId} data-tasks-kind={row.owner.type}
      onClick={e => { if ((e.target as Element).closest('button, a, input, label')) return; inspect(); }}>
      <TaskCheckbox className={'justify-center [@media(hover:hover)]:mt-0.5 [@media(hover:none)]:-my-1.5 [@media(hover:none)]:-ms-2 ' + TOUCH_TARGET}
        checked={checked} disabled={locked}
        onChange={e => events.current.handleToggle(task, e.target.checked)}
        aria-label={[t(checked ? 'tasksList.markIncomplete' : 'tasksList.markComplete'), title, source].filter(Boolean).join(', ')} />
      {hasMeta ? (
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-start gap-2">
            <ClampedTaskText inspect text={task.text} plainText={title} checked={checked} onClick={() => inspect()} onOpenTab={onOpenTab} />
            <TaskQuickActions port={port} priority={task.priority} reminder={task.reminder} onChange={fieldChange} />
          </div>
          <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
            <TaskFields hideQuickActions port={port} today={today} priority={task.priority} reminder={task.reminder} checked={checked}
              onChange={fieldChange} />
            {steps && <Badge icon={<ListChecks aria-hidden="true" />}><span data-tasks-progress="">{steps}</span></Badge>}
            <ItemCounts counts={{ files: task.files, pictures: task.pictures }} muted={checked} onClick={() => inspect()} onOpenTab={onOpenTab} />
            {task.links?.map(({ target, label }) => (
              <button type="button" data-tasks-link="" key={target} onClick={() => events.current.link(target, row)}
                className="inline-flex min-w-0 max-w-full items-center gap-1 text-meta text-accent-strong hover:underline">
                <NotePencil className="shrink-0" aria-hidden="true" /><span className="truncate" dir="auto">{label || noteLinkDisplayText(target)}</span>
              </button>
            ))}
            {showDone && (
              <Badge icon={<CheckCircle aria-hidden="true" />}>{taskDoneFullLabel(task.done!)}</Badge>
            )}
            {sourceBtn(true)}
          </div>
        </div>
      ) : (
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 md:flex-row md:items-center md:gap-3">
          <ClampedTaskText inspect text={task.text} plainText={title} checked={checked} onClick={() => inspect()} onOpenTab={onOpenTab} />
          <TaskQuickActions port={port} priority={task.priority} reminder={task.reminder} onChange={fieldChange} />
          {sourceBtn(false)}
        </div>
      )}
      {canMove && (
        <IconButton label={t('notes:tags.suggestMove', { folder: quickMoveTarget.label })} position="start" data-task-move-across=""
          className="-my-1 shrink-0 [@media(hover:hover)]:opacity-0 group-hover/task:opacity-100 group-focus-within/task:opacity-100"
          onClick={() => {
            void port.change([row.owner], { kind: 'move', spaceId: record.value.spaceId,
              groupId: quickMoveTarget.groupId, folderId: row.owner.folderId }).catch(error => port.toast(taskFailure(error, t)));
          }}>
          {quickMoveTarget.side === 'left' ? <ArrowLeft /> : <ArrowRight />}
        </IconButton>
      )}
    </div>
  );
});
