import { db, requestPersistence, type LocalNote } from '../db';
import type { QuotaUsage } from '../devices/quota';
import { markCopiesPinProtected, newRow, recordCreation } from '../notesRepo/writeCore';
import { FREE_MAX_NOTES, PRO_MAX_NOTES } from '../pricing';
import type { SpaceId } from '../spaceIds';
import { NOTE_MAX_STORED_BYTES, storedNoteBytes } from '../sync/types';
import { writeRecord } from './recordCommand';
import { encodeStandalone, type TaskBody } from './standaloneFormat';
import { bodyOf, projectRecord, sameTaskRevision, standaloneOf, taskCopyTitle } from './standaloneProjection';
import { TaskError } from './taskError';
import { reverseTransition, silencePast, transition, type TaskAction, type TaskFields } from './taskChanges';
import { discardCommand, readCommand, retainCommand } from './taskUndo';

export type NewTask = { id: string; title: string; spaceId: SpaceId } & (
  | { type: 'taskGroup' }
  | { type: 'taskItem'; groupId?: string | null; folderId?: string | null } & TaskFields
);
export interface TaskScope {
  owner: string;
  access(): {
    paid: boolean;
    stamp: boolean;
    canRead: (row: LocalNote) => boolean;
    folderSpace: (id: string) => SpaceId | undefined;
    quota?: Pick<QuotaUsage, 'noteCount' | 'maxNotes' | 'maxTotalBytes' | 'totalBytes'> | null;
  } | undefined;
}

function access(scope: TaskScope) {
  const live = scope.access();
  if (!live) throw new TaskError('access');
  return live;
}

function readable(scope: TaskScope, row: LocalNote) {
  if (row.deleted || !access(scope).canRead(row)) throw new TaskError('access');
}

function unique(ids: string[]) {
  if (!ids.length || new Set(ids).size !== ids.length) throw new TaskError('invalid');
}

function draftRow(input: NewTask) {
  const item = input.type === 'taskItem' ? input : null;
  const row = newRow(input.title.trim(), '', item?.tags, false, input.type, item?.folderId ?? null, input.id);
  const value: TaskBody = { v: 1, spaceId: input.spaceId, occurrence: 0, checked: false, groupId: item?.groupId ?? null,
    sectionId: item?.sectionId ?? undefined, order: item?.order ?? undefined,
    notes: item?.notes || undefined, priority: item?.priority ?? undefined,
    steps: item?.steps?.length ? item.steps : undefined, reminder: item?.reminder ?? undefined };
  row.body = encodeStandalone(row, item ? value : { v: 1, spaceId: input.spaceId });
  return projectRecord(row);
}

export async function commandCapacity(scope: TaskScope, rows: LocalNote[], before: LocalNote[]) {
  const { quota, paid } = access(scope);
  if (rows.length > before.length) {
    const count = await db.notes.where('deleted').equals(0).count();
    const max = quota?.maxNotes ?? (paid ? PRO_MAX_NOTES : FREE_MAX_NOTES);
    if (Math.max(count, quota?.noteCount ?? 0) + rows.length - before.length > max) throw new TaskError('quota', 'items');
  }
  let total = 0;
  for (const row of rows) {
    const size = storedNoteBytes(row);
    if (size > NOTE_MAX_STORED_BYTES) throw new TaskError('quota', 'size');
    total += size;
  }
  if (quota) {
    const delta = total - before.reduce((sum, n) => sum + storedNoteBytes(n), 0);
    if (delta > 0 && quota.totalBytes + delta > quota.maxTotalBytes) throw new TaskError('quota', 'storage');
  }
}

async function destination(scope: TaskScope, row: LocalNote, batch?: Map<string, LocalNote>, previous?: LocalNote) {
  const d = standaloneOf(row);
  if (d.kind !== 'task') return;
  const { groupId, spaceId } = d.value;
  if (row.folderId && access(scope).folderSpace(row.folderId) !== spaceId) throw new TaskError('destination');
  if (!groupId) return;
  const old = previous && standaloneOf(previous);
  if (old?.kind === 'task' && old.value.groupId === groupId && old.value.spaceId === spaceId) return;
  const group = batch?.get(groupId) ?? await db.notes.get(groupId);
  if (!group || group.type !== 'taskGroup' || group.trashed || group.archived || group.locked) throw new TaskError('destination');
  readable(scope, group);
  if (bodyOf(group).spaceId !== spaceId) throw new TaskError('destination');
}

function permitted(scope: TaskScope, row: LocalNote, action?: TaskAction) {
  const d = standaloneOf(row);
  if (d.kind === 'task' && d.value.reminder?.time && !access(scope).paid &&
    (!action || (action.kind === 'edit' && action.reminder !== undefined))) throw new TaskError('alert');
  if (action && (action.kind === 'lock' || action.kind === 'protect') && action.on && !access(scope).paid) {
    throw new TaskError('access');
  }
}

type ExpectedTarget = { group: LocalNote } | { missing: (n: LocalNote) => boolean };

// A retry can cross the alert time, or a time zone. A successfully
// created row keeps the original decision about that occurrence.
function captureBody(row: LocalNote) {
  if (row.type !== 'taskItem') return row.body;
  const d = standaloneOf(row);
  if (d.kind !== 'task' || !d.value.suppression) return row.body;
  return encodeStandalone(row, { ...d.value, suppression: undefined });
}

function firstAlert(row: LocalNote, now: Date) {
  const d = standaloneOf(row);
  if (d.kind !== 'task' || !d.value.reminder?.time) return row;
  const value = silencePast(d.value, now);
  return value.suppression ? { ...row, body: encodeStandalone(row, value) } : row;
}

async function newRows(scope: TaskScope, rows: LocalNote[], target?: ExpectedTarget) {
  const batch = new Map(rows.map(row => [row.id, row]));
  const existing = await db.notes.bulkGet([...batch.keys()]);
  if (existing.some(Boolean)) {
    for (const [i, row] of rows.entries()) {
      const prior = existing[i];
      if (!prior || prior.type !== row.type || prior.title !== row.title || captureBody(prior) !== row.body || prior.trashed ||
        prior.archived || row.folderId !== prior.folderId || JSON.stringify(prior.tags) !== JSON.stringify(row.tags)) {
        throw new TaskError('stale');
      }
      readable(scope, prior);
    }
    return existing as LocalNote[];
  }
  if (target && 'group' in target) {
    const stored = await db.notes.get(target.group.id);
    if (!stored || stored.body !== target.group.body || stored.updatedAt !== target.group.updatedAt) throw new TaskError('stale');
  }
  if (target && 'missing' in target && await db.notes.where('deleted').equals(0).filter(target.missing).first()) {
    throw new TaskError('destination');
  }
  for (const row of rows) {
    await destination(scope, row, batch);
    permitted(scope, row);
  }
  await commandCapacity(scope, rows, []);
}

export async function createTasks(scope: TaskScope, drafts: NewTask[], receipt?: (rows: LocalNote[]) => Promise<void>, target?: ExpectedTarget) {
  access(scope);
  unique(drafts.map(n => n.id));
  return createChecked(scope, drafts.map(draftRow), receipt, target);
}

async function createChecked(scope: TaskScope, rows: LocalNote[], receipt?: (rows: LocalNote[]) => Promise<void>,
  target?: ExpectedTarget) {
  access(scope);
  const created: LocalNote[] = [];
  const result = await db.transaction('rw', [db.notes, db.kv, db.appliedInbox], async () => {
    access(scope);
    const existing = await newRows(scope, rows, target);
    if (!existing) {
      const now = new Date();
      const planned = rows.map(row => firstAlert(row, now));
      if (planned.some((row, i) => row !== rows[i])) await commandCapacity(scope, planned, []);
      for (const row of planned) created.push(await writeRecord(row, true));
    }
    if (receipt) await receipt(existing ?? created);
    for (const row of rows) {
      permitted(scope, row);
      await destination(scope, row);
    }
    access(scope);
    return existing ?? created;
  });
  if (created.length) void requestPersistence();
  for (const row of created) recordCreation(row, false);
  return result;
}

// A deliberate duplicate starts a new series. Copying a scheduled day
// does not authorize a second alarm, a prior completion or a snooze.
export async function duplicateTasks(scope: TaskScope, expected: LocalNote[], documents?: () => Promise<void>,
  copyTitle: (name: string) => string = name => name) {
  unique(expected.map(n => n.id));
  const copies = expected.map(row => {
    readable(scope, row);
    const d = standaloneOf(row);
    if (d.kind !== 'task' || row.trashed || row.locked) throw new TaskError('access');
    const { spaceId, groupId, sectionId, notes, priority, steps, reminder } = d.value;
    const title = taskCopyTitle(row.title, copyTitle(row.title));
    const copy = draftRow({ id: crypto.randomUUID(), type: 'taskItem', spaceId, groupId, sectionId, notes, priority,
      title, tags: row.tags, folderId: row.folderId,
      steps: steps?.map(step => ({ ...step, id: crypto.randomUUID(), checked: false })),
      reminder: reminder && { ...reminder, time: undefined, alertDay: undefined } });
    return { ...copy, pinProtected: row.pinProtected, starred: row.starred, archived: row.archived };
  });
  return createChecked(scope, copies, async () => {
    for (const row of expected) {
      const live = await db.notes.get(row.id);
      if (!live || !sameTaskRevision(row, live)) throw new TaskError('stale');
      readable(scope, live);
    }
    await documents?.();
    for (const row of expected) readable(scope, row);
  });
}

async function membership(scope: TaskScope, row: LocalNote) {
  const body = bodyOf(row);
  if (!('groupId' in body) || !body.groupId) return;
  const group = await db.notes.get(body.groupId);
  if (group && group.type === 'taskGroup' && !group.trashed && !group.deleted &&
    access(scope).canRead(group) && bodyOf(group).spaceId === body.spaceId) return group.title;
}

export async function countMembers(row: LocalNote) {
  const space = bodyOf(row).spaceId;
  return db.notes.where('deleted').equals(0).filter(note => {
    if (note.type !== 'taskItem' || note.trashed) return false;
    const d = standaloneOf(note);
    return d.kind === 'task' && d.value.groupId === row.id && d.value.spaceId === space;
  }).count();
}

export function undoCapture(scope: TaskScope, created: LocalNote[]) {
  const group = created.find(row => row.type === 'taskGroup');
  const members = created.filter(row => {
    const d = standaloneOf(row);
    return d.kind === 'task' && d.value.groupId === group?.id;
  });
  if (group && members.length !== created.length - 1) throw new TaskError('invalid');
  return changeTasks(scope, created, { kind: 'trash', memberCount: members.length });
}

export type TaskRequest = TaskAction | { kind: 'edit' | 'move'; actions: ReadonlyMap<string, TaskAction> };

export async function changeTasks(scope: TaskScope, expected: LocalNote[], request: TaskRequest, now = new Date(),
  receipt?: (rows: LocalNote[], before: LocalNote[]) => Promise<void>) {
  access(scope);
  const ids = expected.map(row => row.id);
  unique(ids);
  const operation = crypto.randomUUID();
  // Rescheduling nests this command in a transaction without an inbox (standaloneCommands.test.ts).
  const stores = receipt ? [db.notes, db.kv, db.replacedCopies, db.appliedInbox] : [db.notes, db.kv, db.replacedCopies];
  const result = await db.transaction('rw', stores, async () => {
    access(scope);
    const before: LocalNote[] = [];
    const rows: LocalNote[] = [];
    const applied: TaskAction[] = [];
    for (const snapshot of expected) {
      const action = 'actions' in request ? request.actions.get(snapshot.id) : request;
      if (!action || action.kind !== request.kind) throw new TaskError('invalid');
      applied.push(action);
      let row = await db.notes.get(snapshot.id);
      if (!row) throw new TaskError('stale');
      if (!sameTaskRevision(row, snapshot)) {
        // The list may already display a repaired title or task state. Only
        // accept that exact projection of the current stored revision.
        row = projectRecord(row);
        if (!sameTaskRevision(row, snapshot)) throw new TaskError('stale');
      }
      readable(scope, row);
      if (row.type === 'taskGroup' && action.kind === 'trash' && action.memberCount !== await countMembers(row)) {
        throw new TaskError('stale');
      }
      const name = action.kind === 'complete' ? await membership(scope, row) : undefined;
      const next = projectRecord(transition(row, action, now, access(scope).stamp, name));
      if (action.kind === 'move') await destination(scope, next, undefined, row);
      permitted(scope, next, action);
      rows.push(next);
      before.push(row);
    }
    await commandCapacity(scope, rows, before);
    for (const row of rows) await writeRecord(row);
    if (request.kind === 'protect' && request.on) await markCopiesPinProtected(ids);
    if (receipt) await receipt(rows, before);
    for (const prev of before) readable(scope, prev);
    for (const [i, row] of rows.entries()) {
      const action = applied[i]!;
      permitted(scope, row, action);
      if (action.kind === 'move') await destination(scope, row, undefined, before[i]);
    }
    access(scope);
    return { operation, rows, before };
  });
  // Changing protection in either direction requires fresh confirmation.
  if (request.kind !== 'protect') {
    retainCommand(scope.owner, operation, { before: result.before, after: result.rows, kind: request.kind, ids, at: now.toISOString() });
  }
  return result;
}

export async function undoTasks(scope: TaskScope, operation: string) {
  access(scope);
  const result = await db.transaction('rw', db.notes, async () => {
    access(scope);
    const undo = readCommand(operation, scope.owner);
    if (!undo || undo.kind === 'protect') throw new TaskError('stale');
    const before: LocalNote[] = [];
    const rows: LocalNote[] = [];
    for (const [i, old] of undo.before.entries()) {
      const current = await db.notes.get(old.id);
      const expected = undo.after[i];
      if (!current || !expected || !sameTaskRevision(current, expected)) throw new TaskError('stale');
      readable(scope, current);
      if (current.locked && undo.kind !== 'lock') throw new TaskError('access');
      const reversed = projectRecord(reverseTransition(current, old));
      if (undo.kind === 'move' && reversed.folderId && access(scope).folderSpace(reversed.folderId) !== bodyOf(reversed).spaceId) {
        throw new TaskError('destination');
      }
      before.push(current);
      rows.push(reversed);
    }
    await commandCapacity(scope, rows, before);
    for (const row of rows) await writeRecord(row);
    for (const prev of before) readable(scope, prev);
    access(scope);
    return { before, rows };
  });
  discardCommand(operation, scope.owner);
  return result;
}
