import type { LocalNote } from '../db';
import { TITLE_MAX_LENGTH } from '../itemLimits';
import { isSpaceId } from '../spaceIds';
import { readStandalone, type TaskBody, type TaskGroupBody } from './standaloneFormat';
import { isStandaloneType } from './standaloneType';
import { TaskError } from './taskError';

type Snapshot = { body: string; signature: string; value: ReturnType<typeof readStandalone> };
const decoded = new WeakMap<LocalNote, Snapshot>();

export function standaloneOf(row: LocalNote) {
  const signature = JSON.stringify([row.type, row.id, row.title, row.folderId, row.archived]);
  const prev = decoded.get(row);
  if (prev?.signature === signature && prev.body === row.body) return prev.value;
  const value = readStandalone(row);
  decoded.set(row, { body: row.body, signature, value });
  return value;
}

export const CONFLICT_SUFFIX = ' (conflict)';

export function taskCopyTitle(original: string, proposed: string) {
  return proposed.length <= TITLE_MAX_LENGTH ? proposed : original;
}

export function projectRecord(row: LocalNote, strict = false): LocalNote {
  if (!isStandaloneType(row.type)) return row;
  // A generated suffix can hide an otherwise valid recovery copy. Restore
  // only the original title, and only if the whole record then validates.
  const source = row.title?.length > TITLE_MAX_LENGTH && row.title.endsWith(CONFLICT_SUFFIX)
    ? { ...row, title: row.title.slice(0, -CONFLICT_SUFFIX.length) } : row;
  const d = readStandalone(source);
  if (d.kind !== 'task' && d.kind !== 'group') {
    if (strict) throw new TaskError('invalid');
    return row;
  }
  const value = d.value;
  const trackers: Record<string, unknown> = { ...row.trackers, taskSpace: value.spaceId };
  if ('checked' in value) trackers.taskState = value.checked ? 'completed' : 'open';
  else delete trackers.taskState;
  return { ...source, trackers };
}

export function taskRevision(row: LocalNote) {
  const d = standaloneOf(row);
  if (d.kind === 'task') return row.updatedAt + '/' + d.value.occurrence;
}

export function taskTextOf(row: LocalNote) {
  const d = standaloneOf(row);
  if (d.kind !== 'task') return '';
  return [d.value.notes, ...(d.value.steps ?? []).map(s => s.title)].filter(Boolean).join('\n');
}

// Filters shielded rows without reading their body.
export function generalItem(row: LocalNote) {
  if (!isStandaloneType(row.type)) return true;
  const state = row.trackers?.taskState;
  if (!isSpaceId(row.trackers?.taskSpace) || row.deleted) return false;
  if (row.type === 'taskGroup') return !!row.trashed;
  return state === 'open' || (state === 'completed' && !!(row.trashed || row.archived));
}

type Membership = { kind: 'inbox' | 'loading' | 'restricted' } | { kind: 'list'; group: LocalNote };
type ProjectedTask = { owner: LocalNote; value: TaskBody; membership: Membership };
type Access = { gated: (n: LocalNote) => boolean; complete: boolean; closed?: boolean };

export function projectTasks(notes: readonly LocalNote[], access: Access) {
  const groups = new Map<string, LocalNote>();
  const items: ProjectedTask[] = [];
  if (access.closed) return { groups, items };
  const known = new Map<string, LocalNote>();
  for (const n of notes) {
    known.set(n.id, n);
    if (n.type !== 'taskGroup' || n.deleted || n.trashed || n.archived || access.gated(n)) continue;
    if (standaloneOf(n).kind === 'group') groups.set(n.id, n);
  }
  function resolve(value: TaskBody): Membership {
    if (!value.groupId) return { kind: 'inbox' };
    const row = known.get(value.groupId);
    if (!row) return { kind: access.complete ? 'inbox' : 'loading' };
    if (row.deleted || row.trashed) return { kind: 'inbox' };
    const group = groups.get(row.id);
    if (!group) return { kind: 'restricted' };
    const d = standaloneOf(group);
    return d.kind === 'group' && d.value.spaceId === value.spaceId ? { kind: 'list', group } : { kind: 'inbox' };
  }
  for (const owner of notes) {
    if (owner.type !== 'taskItem' || owner.deleted || owner.trashed || owner.archived || access.gated(owner)) continue;
    const d = standaloneOf(owner);
    if (d.kind === 'task') items.push({ owner, value: d.value, membership: resolve(d.value) });
  }
  return { groups, items };
}

export function sameTaskRevision(row: LocalNote, snapshot: LocalNote) {
  return row.id === snapshot.id && row.type === snapshot.type && row.updatedAt === snapshot.updatedAt &&
    row.body === snapshot.body && row.title === snapshot.title && row.folderId === snapshot.folderId &&
    row.starred === snapshot.starred && JSON.stringify(row.tags) === JSON.stringify(snapshot.tags) &&
    row.trashed === snapshot.trashed && row.locked === snapshot.locked && row.pinProtected === snapshot.pinProtected &&
    !!row.archived === !!snapshot.archived && !!row.deleted === !!snapshot.deleted &&
    row.trackers?.taskState === snapshot.trackers?.taskState;
}

export function bodyOf(row: unknown): TaskBody | TaskGroupBody {
  const decoded = readStandalone(row);
  if (decoded.kind !== 'task' && decoded.kind !== 'group') throw new TaskError('invalid');
  return decoded.value;
}
