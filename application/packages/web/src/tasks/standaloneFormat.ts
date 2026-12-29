import { strictJson } from '../strictJson';
import { TITLE_MAX_LENGTH } from '../itemLimits';
import { dayNumber, isTime } from '../schedule';
import { isSpaceId, type SpaceId } from '../spaceIds';
import { isValidIsoDay, MAX_TASK_SPAN_DAYS, type TaskReminder, type TaskRepeat } from '../taskReminderSyntax';
import type { TaskDone } from '../taskDoneSyntax';
import type { TaskPriority } from '../taskPrioritySyntax';
import { isUuid } from '../uuid';
import { isStandaloneType } from './standaloneType';

export interface TaskSection { id: string; title: string }
export interface TaskStep { id: string; title: string; checked: boolean }

export interface TaskGroupBody {
  v: 1;
  spaceId: SpaceId;
  sections?: TaskSection[];
}

export interface FinishedTask {
  occurrence: number;
  title: string;
  groupId: string | null;
  groupTitle?: string;
  priority?: TaskPriority;
  reminder: TaskReminder & { repeat: TaskRepeat };
  steps?: TaskStep[];
  done?: TaskDone;
}

export interface TaskBody extends Omit<TaskGroupBody, 'sections'> {
  sectionId?: string;
  order?: number;
  groupId: string | null;
  occurrence: number;
  checked: boolean;
  priority?: TaskPriority;
  notes?: string;
  steps?: TaskStep[];
  reminder?: TaskReminder;
  done?: TaskDone;
  history?: FinishedTask[];
  suppression?: { occurrence: number; day: string; time: string };
}

type Fields = Record<string, unknown>;
type Decoded = { kind: 'legacy' | 'invalid' | 'unsupported' }
  | { kind: 'task'; value: TaskBody }
  | { kind: 'group'; value: TaskGroupBody };

const unsupported = Symbol();
function check(test: unknown): asserts test {
  if (!test) throw new TypeError('Invalid task');
}

function object(raw: unknown): raw is Fields {
  return !!raw && typeof raw === 'object' && !Array.isArray(raw);
}

function fields(raw: unknown, names: string): Fields {
  check(object(raw));
  const known = names.split(' ');
  if (Object.keys(raw).some(k => !known.includes(k))) throw unsupported;
  return raw;
}

function id(v: unknown): asserts v is string {
  check(isUuid(v) && v.toLowerCase() === v);
}

function title(v: unknown): asserts v is string {
  check(typeof v === 'string' && v.trim() && v.length <= TITLE_MAX_LENGTH && !/[\ud800-\udfff]/u.test(v));
}

function sequence(v: unknown): asserts v is number {
  check(typeof v === 'number' && Number.isSafeInteger(v) && v >= 0);
}

function date(v: unknown): asserts v is string {
  check(typeof v === 'string' && isValidIsoDay(v));
}

function validateRepeat(raw: unknown) {
  const { mode, every, unit, interval, weekdays } = fields(raw, 'mode every unit interval weekdays');
  sequence(interval);
  check(interval >= 1 && interval <= 999);
  if (mode === 'after') {
    check(every === undefined && weekdays === undefined && (unit === 'd' || unit === 'w' || unit === 'm' || unit === 'y'));
    return;
  }
  check(mode === 'schedule' && unit === undefined && (every === 'day' || every === 'week' || every === 'month' || every === 'year'));
  if (weekdays !== undefined) {
    check(every === 'week' && Array.isArray(weekdays) && weekdays.length && new Set(weekdays).size === weekdays.length);
    for (const d of weekdays) check(Number.isInteger(d) && d >= 0 && d <= 6);
  }
}

function validateSections(raw: unknown): asserts raw is TaskSection[] {
  check(Array.isArray(raw));
  const ids = new Set<string>();
  for (const section of raw) {
    const s = fields(section, 'id title');
    id(s.id);
    title(s.title);
    check(!ids.has(s.id));
    ids.add(s.id);
  }
}

function validateSnapshot(value: Fields, owner: string, finished: boolean) {
  const { occurrence, groupId, priority, reminder, steps, done } = value;
  sequence(occurrence);
  if (groupId !== null) {
    id(groupId);
    check(groupId !== owner);
  }
  check(priority === undefined || priority === 1 || priority === 2 || priority === 3);
  if (steps !== undefined) {
    check(Array.isArray(steps));
    const ids = new Set<string>();
    for (const step of steps) {
      const s = fields(step, 'id title checked');
      id(s.id);
      title(s.title);
      check(typeof s.checked === 'boolean' && !ids.has(s.id));
      ids.add(s.id);
    }
  }
  if (done !== undefined) {
    const stamp = fields(done, 'day time');
    date(stamp.day);
    check((finished || value.checked) && (stamp.time === undefined || isTime(stamp.time)));
  }
  if (finished) {
    title(value.title);
    if (value.groupTitle !== undefined) title(value.groupTitle);
    check(object(reminder) && reminder.repeat !== undefined);
  }
  if (reminder === undefined) return;
  const { start, day, time, alertDay, repeat } = fields(reminder, 'day start time alertDay repeat');
  date(day);
  if (start !== undefined) {
    date(start);
    check(start < day && dayNumber(day) - dayNumber(start) <= MAX_TASK_SPAN_DAYS);
  }
  if (time !== undefined) check(isTime(time));
  if (alertDay !== undefined) {
    date(alertDay);
    check(time && alertDay !== day);
  }
  if (repeat !== undefined) {
    check(!value.checked);
    validateRepeat(repeat);
  }
}

function validateTask(value: Fields, owner: string): asserts value is Fields & TaskBody {
  fields(value, 'v spaceId groupId sectionId order occurrence checked priority notes steps reminder done history suppression');
  if (value.sectionId !== undefined) {
    check(value.groupId !== null);
    id(value.sectionId);
  }
  if (value.order !== undefined) check(typeof value.order === 'number' && Number.isFinite(value.order) && Math.abs(value.order) <= 1e15);
  check(typeof value.checked === 'boolean');
  check(value.notes === undefined || typeof value.notes === 'string');
  validateSnapshot(value, owner, false);
  sequence(value.occurrence);
  if (value.history !== undefined) {
    check(Array.isArray(value.history));
    let previous = -1;
    for (const item of value.history) {
      const entry = fields(item, 'occurrence title groupId groupTitle priority reminder steps done');
      validateSnapshot(entry, owner, true);
      sequence(entry.occurrence);
      check(entry.occurrence > previous && entry.occurrence < value.occurrence);
      previous = entry.occurrence;
    }
  }
  if (value.suppression !== undefined) {
    const s = fields(value.suppression, 'occurrence day time');
    const r = value.reminder;
    check(!value.checked && object(r) && r.time && r.time === s.time && s.day === (r.alertDay ?? r.day) && s.occurrence === value.occurrence);
  }
}

export function readStandalone(row: unknown): Decoded {
  if (!object(row) || !isStandaloneType(row.type)) return { kind: 'legacy' };
  try {
    id(row.id);
    title(row.title);
    if (row.folderId != null) id(row.folderId);
    check(typeof row.body === 'string');
    const value = strictJson(row.body);
    check(object(value));
    if (typeof value.v === 'number' && value.v > 1) throw unsupported;
    check(value.v === 1 && isSpaceId(value.spaceId));
    if (row.type === 'taskGroup') {
      fields(value, 'v spaceId sections');
      if (value.sections !== undefined) validateSections(value.sections);
      check(row.folderId == null && !row.archived);
      return { kind: 'group', value: { v: 1, spaceId: value.spaceId, sections: value.sections } };
    }
    validateTask(value, row.id);
    return { kind: 'task', value };
  } catch (e) {
    return { kind: e === unsupported ? 'unsupported' : 'invalid' };
  }
}

function canonicalReminder(r?: TaskReminder) {
  if (!r) return undefined;
  const { day, start, time, alertDay, repeat } = r;
  return { start, day, time, alertDay, repeat: repeat?.mode === 'schedule'
    ? { mode: repeat.mode, every: repeat.every, interval: repeat.interval, weekdays: repeat.weekdays?.slice().sort() }
    : repeat && { mode: repeat.mode, interval: repeat.interval, unit: repeat.unit } };
}

function canonicalSteps(steps?: TaskStep[]) {
  return steps?.length ? steps.map(({ id, title, checked }) => ({ id, title, checked })) : undefined;
}

function canonicalDone(d?: TaskDone) {
  return d && { day: d.day, time: d.time };
}

export function encodeStandalone(row: { id: string; type: string; title: string }, value: TaskGroupBody | TaskBody): string {
  const decoded = readStandalone({ ...row, body: JSON.stringify(value) });
  check(decoded.kind === 'task' || decoded.kind === 'group');
  const { v, spaceId } = decoded.value;
  if (decoded.kind === 'group') {
    const { sections } = decoded.value;
    return JSON.stringify({ v, spaceId, sections: sections?.length ? sections.map(({ id, title }) => ({ id, title })) : undefined });
  }
  const { groupId, sectionId, order, occurrence, checked, priority, notes, steps, reminder, done, history, suppression: s } = decoded.value;
  return JSON.stringify({
    v, spaceId, groupId, sectionId, order, occurrence, checked, priority, notes: notes || undefined, steps: canonicalSteps(steps),
    reminder: canonicalReminder(reminder), done: canonicalDone(done),
    history: history?.length ? history.map(h => ({
      occurrence: h.occurrence, title: h.title, groupId: h.groupId, groupTitle: h.groupTitle, priority: h.priority,
      reminder: canonicalReminder(h.reminder), steps: canonicalSteps(h.steps), done: canonicalDone(h.done),
    })) : undefined,
    suppression: s && { occurrence: s.occurrence, day: s.day, time: s.time },
  });
}

// Only notes support Markdown. A damaged payload stops reference collection
// so its files cannot be mistaken for orphans.
export function referenceBody(row: { id: string; title: string; type?: unknown; body: string }) {
  if (row.type === 'taskGroup') return '';
  if (row.type !== 'taskItem') return row.body;
  const decoded = readStandalone(row);
  if (decoded.kind !== 'task') throw new TypeError('Task notes unavailable');
  return decoded.value.notes ?? '';
}
