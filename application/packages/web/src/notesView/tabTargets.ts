import type { LocalNote } from '../db';
import type { TaskView } from '../tasks/taskViews';
import { isUuid } from '../uuid';
import type { View } from '../views';

export const VIEW_TAB_PREFIX = 'view:';
const TASK_PREFIX = `${VIEW_TAB_PREFIX}tasks:`;
type TaskTarget = Exclude<TaskView, `document/${string}`>;
type PlainTabView =
  | 'dashboard'
  | 'home'
  | 'all'
  | 'drawings'
  | 'vault'
  | 'files'
  | 'journal'
  | 'calendar'
  | 'contacts'
  | 'bookmarks';
export type ViewTabId = `view:${PlainTabView}` | `view:tasks:${TaskTarget}`;
type Target = { view: PlainTabView } | { view: 'tasks'; taskView: TaskView; groupId?: string };

const PLAIN_TAB_VIEWS: ReadonlySet<string> = new Set<PlainTabView>([
  'dashboard', 'home', 'all', 'drawings', 'vault', 'files', 'journal', 'calendar', 'contacts', 'bookmarks',
]);
const LIST_TAB_VIEWS: ReadonlySet<string> = new Set<PlainTabView>([
  'home', 'all', 'drawings', 'vault', 'files', 'journal', 'contacts', 'bookmarks',
]);

function taskTarget(value: string): value is TaskTarget {
  switch (value) {
    case 'all': case 'today': case 'scheduled': case 'completed':
    case 'inbox': case 'boards': case 'legacy': case 'notes': return true;
    default: return value.startsWith('group/') && isUuid(value.slice(6)) && value === value.toLowerCase();
  }
}

export function parseViewTab(id: string): Target | null {
  if (!id.startsWith(VIEW_TAB_PREFIX)) return null;
  if (id.startsWith(TASK_PREFIX)) {
    const taskView = id.slice(TASK_PREFIX.length);
    if (!taskTarget(taskView)) return null;
    return taskView.startsWith('group/')
      ? { view: 'tasks', taskView, groupId: taskView.slice(6) }
      : { view: 'tasks', taskView };
  }
  const view = id.slice(VIEW_TAB_PREFIX.length);
  return PLAIN_TAB_VIEWS.has(view) ? { view: view as PlainTabView } : null;
}

export function isViewTabId(id: string): id is ViewTabId {
  return parseViewTab(id) !== null;
}

export function isListViewTab(id: string): boolean {
  const target = parseViewTab(id);
  return !!target && target.view !== 'tasks' && LIST_TAB_VIEWS.has(target.view);
}

export function taskViewTabId(taskView: TaskView): ViewTabId | null {
  return taskTarget(taskView) ? `${TASK_PREFIX}${taskView}` : null;
}

export function viewTabIdFor(view: View, taskView: TaskView = 'all'): ViewTabId | null {
  if (view === 'tasks') return taskViewTabId(taskView);
  return PLAIN_TAB_VIEWS.has(view) ? `view:${view as PlainTabView}` : null;
}

export function taskViewFromTabId(id: string): TaskView | null {
  const target = parseViewTab(id);
  return target?.view === 'tasks' ? target.taskView : null;
}

export function isTaskTabId(id: string): boolean {
  return taskViewFromTabId(id) !== null;
}

export function isTaskSplitPair(pair: { left: string; right: string } | null | undefined): boolean {
  return !!pair && isTaskTabId(pair.left) && isTaskTabId(pair.right);
}

export function viewTabVisible(id: ViewTabId, opts: {
  shutViews: ReadonlySet<View>;
  hiddenViews?: readonly string[];
  groupsById: ReadonlyMap<string, LocalNote>;
  spaceScope?: (n: LocalNote) => boolean;
}): boolean {
  const target = parseViewTab(id);
  if (!target || opts.shutViews.has(target.view) || (target.view !== 'home' && opts.hiddenViews?.includes(target.view))) return false;
  if (target.view !== 'tasks' || !target.groupId) return true;
  const group = opts.groupsById.get(target.groupId);
  return !!group && group.type === 'taskGroup' && !group.deleted && !group.trashed && (!opts.spaceScope || opts.spaceScope(group));
}
