import type { LocalNote } from '../db';
import type { ListPrefs } from '../listPrefs';
import { queryMatchesFields } from '../textMatch';
import { stripToPlainText } from '../notesViewUtils';
import { extractAllTasks, nativeTask, type TaskItem } from './extract';
import { projectTasks, taskTextOf } from './standaloneProjection';
import type { TaskPriority } from '../taskPrioritySyntax';
import type { FinishedTask } from './standaloneFormat';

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
  const standalone = new Map(items.map(p => [p.owner.id, p]));
  const finishedByOwner = new Map<string, Map<number, FinishedTask>>();
  const rows: TaskRow[] = [];
  const counts = new Map<string, number>();
  const add = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
  const sources = new Map<string, LocalNote>();
  for (const n of byId.values()) {
    if (n.type === 'task') sources.set(n.id, n);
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
    rows.push({ key, owner, group, category, day, period, title, task, restricted, finished });
    if (task.checked) {
      add('completed');
      continue;
    }
    add('all');
    add(category);
    if (!task.standalone) add('document/' + owner.id);
    if (day) add('scheduled');
    if (period) add('today');
  }
  return { rows, groups, sources, counts };
}

export function filterTasks(rows: TaskRow[], view: TaskView, filters: TaskFilters) {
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
    if (priorityMatch && dateMatch && (!task.checked || filters.includeDone)) inAll++;
    if (view === 'completed') {
      if (!task.checked) continue;
    } else {
      if (task.checked && !filters.includeDone) continue;
      if (view === 'today' ? !period : view === 'scheduled' ? !day :
        view !== 'all' && view !== category && view !== 'document/' + task.noteId) continue;
    }
    if (dateMatch && task.priority) add(task.priority);
    if (priorityMatch) {
      add(date);
      if (active) add('active');
    }
    if (priorityMatch && dateMatch) selected.push(row);
  }
  const order = { overdue: 0, due: 1, progress: 2 };
  const stamp = (row: TaskRow) => (row.task.done?.day ?? '') + (row.task.done?.time ?? '');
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
    return done || b.task.editedAt.localeCompare(a.task.editedAt);
  });
  return { selected, inAll, facets };
}
