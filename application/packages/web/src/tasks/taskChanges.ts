import { TaskError } from './taskError';
import type { LocalNote } from '../db';
import type { SpaceId } from '../spaceIds';
import { taskDoneNow } from '../taskDoneSyntax';
import type { TaskPriority } from '../taskPrioritySyntax';
import { nextTaskReminder, taskAlertPassed, type TaskReminder } from '../taskReminderSyntax';
import type { TaskBody, TaskGroupBody, TaskSection, TaskStep, FinishedTask } from './standaloneFormat';
import { bodyOf } from './standaloneProjection';
import { restoredContent } from './taskHistory';
import { changedRecord } from './recordCommand';

export type TaskFields = {
  title?: string;
  priority?: TaskPriority | null;
  reminder?: TaskReminder | null;
  notes?: string;
  steps?: TaskStep[];
  sectionId?: string | null;
  order?: number | null;
  tags?: string[];
};

export type TaskAction =
  | { kind: 'complete'; finishSteps?: boolean }
  | { kind: 'reopen' }
  | { kind: 'clearHistory' }
  | { kind: 'edit'; sections?: TaskSection[] } & TaskFields
  | { kind: 'move'; spaceId: SpaceId; groupId: string | null; folderId: string | null; confirmed?: boolean }
  | { kind: 'trash'; memberCount?: number }
  | { kind: 'archive' | 'restore' | 'unarchive' }
  | { kind: 'star' | 'lock' | 'protect'; on: boolean }
  | { kind: 'version'; version: Parameters<typeof restoredContent>[1] };

export function silencePast(value: TaskBody, now: Date) {
  const { reminder: r, occurrence } = value;
  if (!r?.time || value.checked) return { ...value, suppression: undefined };
  const day = r.alertDay ?? r.day;
  const passed = taskAlertPassed(r, now);
  return { ...value, suppression: passed ? { occurrence, day, time: r.time } : undefined };
}

function complete(row: LocalNote, value: TaskBody, finishSteps: boolean, stamp: boolean, now: Date, groupTitle?: string): TaskBody {
  if (value.checked) throw new TaskError('stale');
  if (value.steps?.some(s => !s.checked) && !finishSteps) throw new TaskError('steps');
  const steps = value.steps?.map(s => ({ ...s, checked: true }));
  const at = taskDoneNow(now);
  const done = stamp ? at : undefined;
  const { reminder, occurrence, groupId, priority } = value;
  if (!reminder?.repeat) return { ...value, checked: true, steps, done, suppression: undefined };
  const next = nextTaskReminder(reminder, at.day);
  if (!next) throw new TaskError('invalid');
  const finished: FinishedTask = { title: row.title, occurrence, groupId, groupTitle, steps, done, priority,
    reminder: { ...reminder, repeat: reminder.repeat } };
  return silencePast({
    ...value, occurrence: occurrence + 1, reminder: next, done: undefined,
    steps: steps?.map(s => ({ ...s, checked: false })), history: [...(value.history ?? []), finished],
  }, now);
}

export function transition(row: LocalNote, action: TaskAction, now: Date, stamp: boolean, groupTitle?: string) {
  const current = bodyOf(row);
  function write(value: TaskBody | TaskGroupBody, patch: Parameters<typeof changedRecord>[2] = {}) {
    return changedRecord(row, value, patch);
  }
  if (row.trashed ? action.kind !== 'restore' : action.kind === 'restore') throw new TaskError('stale');
  if (row.archived && !row.trashed && action.kind !== 'unarchive' && action.kind !== 'trash') throw new TaskError('access');
  const recovering = (row.trashed && action.kind === 'restore') || (row.archived && action.kind === 'unarchive');
  if (row.locked && !recovering && !(action.kind === 'lock' && !action.on)) throw new TaskError('access');
  switch (action.kind) {
    case 'trash': return write(current, { trashed: 1 });
    case 'restore': return write('checked' in current ? silencePast(current, now) : current, { trashed: 0 });
    case 'lock': return write(current, { locked: +action.on });
    case 'protect': return write(current, { pinProtected: +action.on });
    case 'version': {
      const restored = restoredContent(row, action.version);
      return write(restored.value, restored.patch);
    }
  }
  if (!('checked' in current)) {
    if (action.kind !== 'edit' || (action.title === undefined && action.sections === undefined) ||
        (action.title !== undefined && (typeof action.title !== 'string' || !action.title.trim())) ||
        (action.sections !== undefined && !Array.isArray(action.sections)) ||
        Object.keys(action).some(k => !['kind', 'title', 'sections'].includes(k))) {
      throw new TaskError('invalid');
    }
    return write({ ...current, sections: action.sections ?? current.sections }, { title: action.title?.trim() ?? row.title });
  }
  switch (action.kind) {
    case 'clearHistory': return write({ ...current, history: undefined });
    case 'star': return write(current, { starred: +action.on });
    case 'archive': return write(current, { archived: 1 });
    case 'unarchive':
      if (!row.archived) throw new TaskError('stale');
      return write(silencePast(current, now), { archived: 0 });
    case 'move': {
      if (current.spaceId !== action.spaceId && !action.confirmed) throw new TaskError('destination');
      const changed = current.groupId !== action.groupId || current.spaceId !== action.spaceId;
      return write({ ...current, spaceId: action.spaceId, groupId: action.groupId,
        ...(changed && { sectionId: undefined, order: undefined }) }, { folderId: action.folderId });
    }
    case 'complete':
      return write(complete(row, current, !!action.finishSteps, stamp, now, groupTitle));
    case 'reopen':
      if (!current.checked) throw new TaskError('stale');
      return write(silencePast({ ...current, checked: false, done: undefined }, now));
    case 'edit': {
      if (action.sections !== undefined) throw new TaskError('invalid');
      let value = { ...current };
      if (action.sectionId !== undefined) value.sectionId = current.groupId ? action.sectionId ?? undefined : undefined;
      if (action.order !== undefined) value.order = action.order ?? undefined;
      if (action.notes !== undefined) value.notes = action.notes || undefined;
      if (action.priority !== undefined) value.priority = action.priority ?? undefined;
      if (action.steps !== undefined) value.steps = action.steps.length ? action.steps : undefined;
      if (action.reminder !== undefined) value = silencePast({ ...value, reminder: action.reminder ?? undefined }, now);
      return write(value, { title: action.title?.trim() ?? row.title, tags: action.tags ?? row.tags });
    }
  }
}

export function reverseTransition(row: LocalNote, before: LocalNote) {
  if (before.type !== row.type || before.id !== row.id) throw new TaskError('stale');
  const { title, tags, folderId, archived, starred, pinProtected, locked, trashed } = before;
  return changedRecord(row, bodyOf(before), { title, tags, folderId, archived, starred, pinProtected, locked, trashed });
}
