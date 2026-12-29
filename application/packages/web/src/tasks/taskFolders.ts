import { db, type LocalNote } from '../db';
import { subtreeIds } from '../folders';
import { bulkMoveToFolder } from '../notesRepo/trashAndBulk';
import { type SpaceId, storedFolderSpaces } from '../spaces';
import { fromLockedRead } from '../settingsSeal';
import type { UserSettings } from '../userSettings';
import { changedRecord, writeRecord } from './recordCommand';
import { projectRecord, sameTaskRevision, standaloneOf } from './standaloneProjection';
import { TaskError } from './taskError';
import { commandCapacity, type TaskScope } from './taskCommands';
import { retainCommand } from './taskUndo';

type Settings = Pick<UserSettings, 'folders' | 'itemStyles'>;
type FolderPlan = {
  id: string;
  operation: string;
  tree: string;
  next: string;
  folders: string[];
  before: LocalNote[];
  moves: { id: string; folderId: string | null; spaceId: SpaceId; groupId: string | null }[];
  removed: string[];
  parent: string | null;
};
type Save = (updater: (prev: UserSettings) => UserSettings) => false | void;
export type FolderEdit = (prev: UserSettings) => UserSettings;

function shape(tree: Settings) {
  const spaces = storedFolderSpaces(tree.folders, tree.itemStyles);
  return JSON.stringify(tree.folders.map(f => [f.id, f.parentId, f.order, f.name, spaces.get(f.id)]).sort(([a], [b]) =>
    String(a).localeCompare(String(b), 'en')));
}

function ancestry(tree: Settings, folder: string) {
  const entries = new Map(tree.folders.map(f => [f.id, f]));
  const seen = new Set<string>();
  let id: string | null = folder;
  while (id) {
    if (seen.has(id)) throw new TaskError('destination');
    seen.add(id);
    const node = entries.get(id);
    if (!node) throw new TaskError('destination');
    id = node.parentId;
  }
}

function inspect(scope: TaskScope, row: LocalNote) {
  if (row.deleted || row.locked || !scope.access()?.canRead(row)) throw new TaskError('access');
  const d = standaloneOf(row);
  if (d.kind !== 'task') throw new TaskError('invalid');
  return d.value;
}

// Check every descendant before disclosing the size of a cross-space move.
// A root deletion clears the folder without touching the stored list or space.
export function planFiling(scope: TaskScope, all: LocalNote[], id: string, current: UserSettings,
  edit: FolderEdit, restore?: { before: LocalNote[]; after: LocalNote[] }) {
  if (fromLockedRead(current)) throw new TaskError('access');
  const next = edit(current);
  const branch = subtreeIds(current.folders, id);
  const old = storedFolderSpaces(current.folders, current.itemStyles);
  const spaces = storedFolderSpaces(next.folders, next.itemStyles);
  ancestry(current, id);
  const removed = [...branch].filter(f => !spaces.has(f));
  const parent = current.folders.find(f => f.id === id)?.parentId ?? null;
  const before = all.filter(n => n.type === 'taskItem' && !n.deleted && n.folderId && branch.has(n.folderId));
  const moves: FolderPlan['moves'] = [];
  if (restore && restore.after.length !== before.length) throw new TaskError('stale');
  for (const row of before) {
    const value = inspect(scope, row);
    const folder = row.folderId!;
    ancestry(current, folder);
    if (value.spaceId !== old.get(folder)) throw new TaskError('destination');
    const folderId = spaces.has(folder) ? folder : parent;
    if (folderId) ancestry(next, folderId);
    const spaceId = folderId ? spaces.get(folderId)! : value.spaceId;
    if (spaceId === value.spaceId && folderId === folder) continue;
    let groupId = spaceId === value.spaceId ? value.groupId : null;
    if (restore) {
      const prior = restore.before.find(n => n.id === row.id);
      if (!prior || !restore.after.some(n => sameTaskRevision(row, n))) throw new TaskError('stale');
      const original = inspect(scope, prior);
      if (original.spaceId !== spaceId || prior.folderId !== folderId) throw new TaskError('stale');
      groupId = original.groupId;
    }
    moves.push({ id: row.id, folderId, spaceId, groupId });
  }
  return { id, operation: crypto.randomUUID(), tree: shape(current), next: shape(next),
    folders: [...branch], before, moves, removed, parent } satisfies FolderPlan;
}

export async function commitFiling(scope: TaskScope, plan: FolderPlan, edit: FolderEdit, save: Save) {
  const result = await db.transaction('rw', db.notes, async () => {
    if (!scope.access()) throw new TaskError('access');
    const rows = await db.notes.where('folderId').anyOf(plan.folders).and(n => n.type === 'taskItem' && !n.deleted).toArray();
    const expected = new Map(plan.before.map(n => [n.id, n]));
    if (rows.length !== expected.size) throw new TaskError('stale');
    const before: LocalNote[] = [];
    const after: LocalNote[] = [];
    const moves = new Map(plan.moves.map(m => [m.id, m]));
    for (const row of rows) {
      const snapshot = expected.get(row.id);
      if (!snapshot || !sameTaskRevision(row, snapshot)) throw new TaskError('stale');
      const value = inspect(scope, row);
      const move = moves.get(row.id);
      if (!move) continue;
      const { spaceId, groupId, folderId } = move;
      const movedList = groupId !== value.groupId || spaceId !== value.spaceId;
      before.push(row);
      after.push(projectRecord(changedRecord(row, {
        ...value, spaceId, groupId, ...(movedList ? { sectionId: undefined, order: undefined } : {}),
      }, { folderId })));
    }
    if (before.length !== moves.size) throw new TaskError('stale');
    await commandCapacity(scope, after, before);
    for (const row of after) await writeRecord(row);
    if (plan.removed.length) await bulkMoveToFolder({ removedFolders: new Set(plan.removed) }, plan.parent);
    for (const row of plan.before) inspect(scope, row);
    let applied = false;
    const saved = save(prev => {
      if (fromLockedRead(prev) || shape(prev) !== plan.tree) throw new TaskError('stale');
      const next = edit(prev);
      if (shape(next) !== plan.next) throw new TaskError('stale');
      applied = true;
      return next;
    });
    if (!applied || saved === false) throw new TaskError('stale');
    return { before, after };
  });
  if (result.after.length) {
    retainCommand(scope.owner, plan.operation, {
      before: result.before, after: result.after, kind: 'move',
      ids: result.before.map(n => n.id), at: new Date().toISOString(),
    });
  }
  return result;
}
