import type { LocalNote } from '../db';
import type { SpaceId } from '../spaceIds';
import type { TaskRequest, TaskScope } from './taskCommands';
import { TaskError } from './taskError';
import type { TaskAction } from './taskChanges';
import { standaloneOf } from './standaloneProjection';
import { isStandaloneType } from './standaloneType';

export type SelectionChange = TaskAction | { kind: 'tag'; tag: string; add: boolean }
  | { kind: 'retag'; from: string; target: string | null }
  | { kind: 'file'; folderId: string | null; spaceId?: SpaceId; confirmed?: boolean };

function requestFor(row: LocalNote, change: SelectionChange): TaskAction | null {
  if (change.kind === 'file') {
    const d = standaloneOf(row);
    if (d.kind !== 'task') throw new TaskError('destination');
    const spaceId = change.spaceId ?? d.value.spaceId;
    const same = spaceId === d.value.spaceId;
    if (same && (row.folderId ?? null) === change.folderId) return null;
    return { kind: 'move', spaceId, folderId: change.folderId, confirmed: change.confirmed,
      groupId: same ? d.value.groupId : null };
  }
  if (change.kind === 'retag') {
    if (!row.tags.includes(change.from)) return null;
    const tags = row.tags.flatMap(tag => tag === change.from ? change.target ? [change.target] : [] : [tag]);
    return { kind: 'edit', tags: [...new Set(tags)] };
  }
  if (change.kind === 'tag') {
    const tag = change.tag;
    const other = row.tags.filter(value => value.toLowerCase() !== tag.toLowerCase());
    if (!tag || change.add === (other.length !== row.tags.length)) return null;
    return { kind: 'edit', tags: change.add ? [...other, tag] : other };
  }
  if (change.kind === 'archive' && row.archived || change.kind === 'restore' && !row.trashed ||
    change.kind === 'unarchive' && !row.archived || change.kind === 'trash' && row.trashed ||
    change.kind === 'star' && !!row.starred === change.on || change.kind === 'protect' && !!row.pinProtected === change.on ||
    change.kind === 'lock' && !!row.locked === change.on) return null;
  return change;
}

// The document write is nested inside the task transaction. Losing the
// revision or access to any task aborts the entire selection.
export async function changeSelection(port: {
  scope: TaskScope; notes: LocalNote[];
  change: (expected: LocalNote[], request: TaskRequest, receipt?: () => Promise<void>) => Promise<unknown>;
}, ids: string[], change: SelectionChange,
  writeDocuments: (ids: string[]) => Promise<number>) {
  const selected = new Set(ids);
  const expected: LocalNote[] = [];
  const actions = new Map<string, TaskAction>();
  for (const row of port.notes) {
    if (!selected.has(row.id) || !isStandaloneType(row.type)) continue;
    selected.delete(row.id);
    if (!port.scope.access()?.canRead(row)) throw new TaskError('access');
    const action = requestFor(row, change);
    if (action) {
      expected.push(row);
      actions.set(row.id, action);
    }
  }
  if (change.kind === 'file' && !change.folderId && change.spaceId && change.spaceId !== 'personal' && selected.size) {
    throw new TaskError('destination');
  }
  if (!expected.length) return selected.size ? writeDocuments([...selected]) : 0;
  const request: TaskRequest = change.kind === 'file' || change.kind === 'tag' || change.kind === 'retag'
    ? { kind: change.kind === 'file' ? 'move' : 'edit', actions } : change;
  let count = 0;
  await port.change(expected, request, selected.size ? async () => { count = await writeDocuments([...selected]); } : undefined);
  return count + expected.length;
}
