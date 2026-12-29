import type { LocalNote } from '../db';
import type { BoardType } from '../calloutKeywords';
import type { CheckedTaskBehavior } from '../userSettings';
import type { ListPrefs, TaskSort } from '../listPrefs';
import { queryMatchesFields } from '../textMatch';
import { hasStructuredBody, stripToPlainText } from '../notesViewUtils';
import { extractAllTasks, nativeTask, type TaskItem } from './extract';
import { boardKind } from './kanbanSync';
import { projectTasks, standaloneOf, taskTextOf } from './standaloneProjection';
import type { TaskPriority } from '../taskPrioritySyntax';
import type { TaskAction } from './taskChanges';
import type { FinishedTask, TaskSection } from './standaloneFormat';

export type TaskView = 'all' | 'today' | 'scheduled' | 'completed' | 'inbox' | 'boards' | 'legacy' | 'notes' | `group/${string}` | `document/${string}`;
type Category = Extract<TaskView, 'inbox' | 'boards' | 'legacy' | 'notes' | `group/${string}`>;
type DueGroup = 'overdue' | 'due' | 'progress';

export const dateLabels = {
  active: 'shell:standalone.activeToday', overdue: 'shell:taskReminder.filterPastDue', due: 'trackers:medication.dueToday', progress: 'editor:kanban.inProgress',
  upcoming: 'shell:taskReminder.filterUpcoming', undated: 'shell:standalone.undated',
} as const;

export interface TaskRow {
  task: TaskItem;
  key: string;
  owner: LocalNote;
  title: string;
  group?: LocalNote;
  sectionId?: string;
  order?: number;
  category: Category;
  day?: string;
  period?: DueGroup;
  restricted: boolean;
  finished?: FinishedTask;
}

export type TaskFilters = {
  search?: string;
  priority?: TaskPriority;
  includeDone?: boolean;
  date?: keyof typeof dateLabels;
  hideBoards?: boolean;
};

export function listSections(group?: LocalNote): TaskSection[] {
  const decoded = group && standaloneOf(group);
  return decoded?.kind === 'group' ? decoded.value.sections ?? [] : [];
}

function dueGroup(day: string | undefined, start: string | undefined, today: string): DueGroup | undefined {
  if (!day) return;
  if (day < today) return 'overdue';
  if (day === today) return 'due';
  if (start && start <= today) return 'progress';
}

// Count the open owner once in its home category. Today and Scheduled
// intentionally overlap that partition. A reminder alone never sets Today.
export function taskViews(owners: LocalNote[], gated: (n: LocalNote) => boolean, today: string,
  prefs: Pick<ListPrefs, 'showNoteTasks' | 'showProtected' | 'showLocked'>, complete = true) {
  const hidden = (n: LocalNote) => gated(n) || !!((n.pinProtected && !prefs.showProtected) || (n.locked && !prefs.showLocked));
  const { groups, items } = projectTasks(owners, { gated: hidden, complete });
  const byId = new Map(owners.filter(n => !n.deleted && !n.trashed && !n.archived && !hidden(n)).map(n => [n.id, n]));
  const sectionIds = new Map([...groups].map(([id, group]) => [id, new Set(listSections(group).map(s => s.id))]));
  const standalone = new Map(items.map(p => [p.owner.id, p]));
  const finishedByOwner = new Map<string, Map<number, FinishedTask>>();
  const rows: TaskRow[] = [];
  const counts = new Map<string, number>();
  const add = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
  const sources = new Map<string, LocalNote>();
  const boards = new Map<string, LocalNote>();
  const boardKinds = new Map<string, BoardType>();
  for (const n of byId.values()) {
    if (n.type === 'task') sources.set(n.id, n);
    if (n.type !== 'template' && !hasStructuredBody(n.type)) {
      const kind = boardKind(n.body);
      if (kind) {
        boards.set(n.id, n);
        boardKinds.set(n.id, kind);
      }
    }
  }
  for (const task of extractAllTasks([...byId.values()])) {
    const owner = byId.get(task.noteId)!;
    if (!prefs.showNoteTasks && !nativeTask(task, owner)) continue;
    const projected = standalone.get(owner.id);
    const membership = projected?.membership;
    let finished: FinishedTask | undefined;
    if (task.standalone?.history && projected) {
      let past = finishedByOwner.get(owner.id);
      if (!past) {
        past = new Map(projected.value.history?.map(h => [h.occurrence, h]));
        finishedByOwner.set(owner.id, past);
      }
      finished = past.get(task.lineIdx);
    }
    const group = finished ? groups.get(finished.groupId ?? '') : membership?.kind === 'list' ? membership.group : undefined;
    const category: Category = task.standalone ? group ? `group/${group.id}` : 'inbox' :
      task.board ? 'boards' : owner.type === 'task' ? 'legacy' : 'notes';
    if (!task.standalone) sources.set(owner.id, owner);
    const key = owner.id + '/' + task.lineIdx + '/' + (task.source?.item ?? '');
    const title = task.standalone ? task.text : stripToPlainText(task.text).trim();
    const day = task.reminder?.day;
    const period = dueGroup(day, task.reminder?.start, today);
    const restricted = finished ? !!finished.groupId && !group : membership?.kind === 'loading' || membership?.kind === 'restricted';
    const value = !finished ? projected?.value : undefined;
    const sectionId = group && value?.sectionId && sectionIds.get(group.id)?.has(value.sectionId) ? value.sectionId : undefined;
    rows.push({ key, owner, group, category, day, period, title, task, restricted, finished, sectionId, order: value?.order });
    if (task.checked) {
      add('completed');
      continue;
    }
    add('all');
    add(category);
    if (task.board) add('board/' + owner.id);
    if (!task.standalone) add('document/' + owner.id);
    if (day) add('scheduled');
    if (period) add('today');
  }
  return { rows, groups, sources, boards, boardKinds, counts };
}

export function filterTasks(rows: TaskRow[], view: TaskView, filters: TaskFilters, preference?: TaskSort,
  checkedBehavior: CheckedTaskBehavior = 'sink', includeListDone = checkedBehavior === 'group') {
  const list = view === 'all' || view === 'inbox' || view.startsWith('group/');
  const implicitDone = list && includeListDone;
  let openCount = 0;
  const matches = filters.search?.trim() ? queryMatchesFields(filters.search.trim()) : undefined;
  const selected: TaskRow[] = [];
  const facets = new Map<string | number, number>();
  const add = (key: string | number) => facets.set(key, (facets.get(key) ?? 0) + 1);
  let inAll = 0;
  for (const row of rows) {
    const { owner, title, task, category, group, day, period } = row;
    if (filters.hideBoards && task.board) continue;
    const date = day ? period ?? 'upcoming' : 'undated';
    const active = period === 'due' || period === 'progress';
    const priorityMatch = !filters.priority || task.priority === filters.priority;
    const dateMatch = !filters.date || filters.date === date || (filters.date === 'active' && active);
    if (matches) {
      const snapshot = row.finished;
      const fields = snapshot
        ? [title, row.restricted ? '' : snapshot.groupTitle ?? '', ...(snapshot.steps ?? []).map(s => s.title)]
        : [title, group?.title ?? '', task.standalone ? taskTextOf(owner) : task.noteTitle, ...owner.tags];
      if (!matches(fields)) continue;
    }
    if (priorityMatch && dateMatch && (!task.checked || (filters.includeDone && !implicitDone))) inAll++;
    if (view === 'completed') {
      if (!task.checked) continue;
    } else {
      if (task.checked && !filters.includeDone && !implicitDone) continue;
      if (view === 'today' ? !period : view === 'scheduled' ? !day :
        view !== 'all' && view !== category && view !== 'document/' + task.noteId) continue;
    }
    if (priorityMatch && dateMatch) {
      selected.push(row);
      if (!task.checked) openCount++;
    }
    if (implicitDone && task.checked) continue;
    if (dateMatch && task.priority) add(task.priority);
    if (priorityMatch) {
      add(date);
      if (active) add('active');
    }
  }
  const order = { overdue: 0, due: 1, progress: 2 };
  const stamp = (row: TaskRow) => (row.task.done?.day ?? '') + (row.task.done?.time ?? '');
  const sections = view.startsWith('group/') ? new Map(listSections(selected[0]?.group).map((s, i) => [s.id, i])) : undefined;
  const sort = list
    ? preference ?? (filters.date === 'upcoming' ? 'due' : 'edited') : undefined;
  selected.sort((a, b) => {
    if (view === 'completed') return stamp(b).localeCompare(stamp(a));
    if (view === 'notes' || view === 'boards' || view === 'legacy') {
      const source = a.task.noteTitle.localeCompare(b.task.noteTitle) || a.owner.id.localeCompare(b.owner.id);
      if (source) return source;
    }
    const done = Number(a.task.checked) - Number(b.task.checked);
    if (view === 'today' || view === 'scheduled') {
      const section = view === 'today' ? order[a.period!] - order[b.period!] : 0;
      return section || a.day!.localeCompare(b.day!) || done || (a.task.priority ?? 4) - (b.task.priority ?? 4);
    }
    if (done && (!list || checkedBehavior !== 'keep')) return done;
    if (sections?.size && (!a.task.checked || checkedBehavior === 'keep')) {
      const section = (sections.get(a.sectionId ?? '') ?? -1) - (sections.get(b.sectionId ?? '') ?? -1);
      if (section) return section;
    }
    if (sort === 'manual') {
      const rank = (a.order ?? Infinity) - (b.order ?? Infinity);
      if (rank) return rank;
    }
    if (sort === 'due') {
      const day = a.day && b.day ? a.day.localeCompare(b.day) : Number(!a.day) - Number(!b.day);
      if (day) return day;
      const priority = (a.task.priority ?? 4) - (b.task.priority ?? 4);
      if (priority) return priority;
    }
    return b.task.editedAt.localeCompare(a.task.editedAt) || (sort ? a.key.localeCompare(b.key) : 0);
  });
  return { selected, ...(implicitDone && { openCount }), inAll, facets, sort };
}

export type TaskDrop = { id: string; side: 'before' | 'after' | 'section' };

// Only a named list changes membership. All and Inbox share the item's rank.
export function taskReorder(rows: TaskRow[], view: TaskView, key: string, target: TaskDrop) {
  const moving = rows.find(r => r.key === key);
  const anchor = rows.find(r => r.key === target.id);
  if (!moving || (target.side !== 'section' && (!anchor || anchor === moving))) return;
  const named = view.startsWith('group/');
  const sectionId = target.side === 'section' ? target.id : anchor?.sectionId;
  if (target.side === 'section' && (!named || !listSections(moving.group).some(s => s.id === sectionId))) return;
  const changed = named && moving.sectionId !== sectionId;
  const peers = named ? rows.filter(r => r.sectionId === sectionId) : [...rows];
  const from = peers.indexOf(moving);
  if (from >= 0) peers.splice(from, 1);
  const at = anchor ? peers.indexOf(anchor) + Number(target.side === 'after') : 0;
  if (at === from && !changed) return;
  const left = peers[at - 1]?.order;
  const right = peers[at]?.order;
  const rank = left === undefined ? (right ?? 2000) - 1000 : right === undefined ? left + 1000 : (left + right) / 2;
  // Seed natural order on the first drag, or recover exhausted gaps without rounding two ranks together.
  const unsorted = peers.some((r, i) => i > 0 && (r.order ?? Infinity) < (peers[i - 1]!.order ?? Infinity));
  const noGap = left !== undefined && right !== undefined && (right - left < 1e-6 || rank <= left || rank >= right);
  const unranked = (at > 0 && left === undefined) || (at < peers.length && right === undefined);
  const rebalance = unsorted || noGap || unranked || Math.abs(rank) > 1e15;
  peers.splice(at, 0, moving);
  const actions = new Map<string, TaskAction>();
  const owners: LocalNote[] = [];
  for (const [i, row] of peers.entries()) {
    const order = rebalance ? (i + 1) * 1000 : rank;
    if (row !== moving && (!rebalance || row.order === order)) continue;
    owners.push(row.owner);
    actions.set(row.owner.id, { kind: 'edit', order, ...(row === moving && changed && { sectionId: sectionId ?? null }) });
  }
  return { owners, actions };
}
