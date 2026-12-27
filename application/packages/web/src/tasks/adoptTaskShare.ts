import type { TaskPort } from '../notesView/useStandalone';
import { getNote } from '../notesRepo';
import { commitShare, recordTaskShare, type ShareSource } from '../shareReceipts';
import { isSpaceId } from '../spaceIds';
import { NOTE_MAX_STORED_BYTES, storedNoteBytes } from '../sync/types';
import { literalNotes, matchesShareTask, splitTaskShare, type SharedTask } from './shareTask';
import { appendToNote } from './noteWrites';
import { formatSharedTaskLine } from './bodyEdits';
import { TaskError } from './taskError';
import { createTasks, type TaskScope } from './taskCommands';

export async function adoptTaskShare(port: Pick<TaskPort, 'scope' | 'canShare'>, source: ShareSource,
  input: SharedTask, live: () => boolean, fallback: string) {
  const d = input.taskDestination;
  if (!d || !isSpaceId(d.spaceId) || input.taskListId || source.account !== port.scope.owner ||
    !['inbox', 'list', 'document'].includes(d.kind) || (d.kind === 'inbox' && 'id' in d)) return null;
  const active = () => live() && port.canShare(d.spaceId, input.folderId);
  if (!active()) return null;
  const target = d.kind === 'inbox' ? null : await getNote(d.id);
  const scope: TaskScope = { ...port.scope, access() {
    const gate = active() && port.scope.access();
    if (!gate) return;
    return { ...gate, canRead: row => gate.canRead(row) && !row.pinProtected };
  } };
  const gate = scope.access();
  if (!gate || (d.kind !== 'inbox' && (!target || !gate.canRead(target) || !matchesShareTask(target, d, gate.folderSpace)))) return null;
  if (d.kind === 'document') {
    if (!target || input.folderId || input.tags?.length) return null;
    const line = formatSharedTaskLine(input);
    if (!line) return null;
    return commitShare([source], async () => {
      const written = await appendToNote(target.id, target.body, [line], true, row => {
        const now = scope.access();
        return !now || !now.canRead(row) || !matchesShareTask(row, d, now.folderSpace);
      }, { rawMarkdown: true, expected: target, current: active });
      if (!written) return null;
      if (storedNoteBytes({ ...target, body: written }) > NOTE_MAX_STORED_BYTES) throw new TaskError('quota');
      return target.id;
    });
  }
  const { title, text } = splitTaskShare(input, fallback);
  const rows = await createTasks(scope, [{
    type: 'taskItem', id: crypto.randomUUID(), title, notes: literalNotes(text), spaceId: d.spaceId,
    groupId: target?.id, folderId: input.folderId, tags: input.tags,
  }], async ([row]) => recordTaskShare(source, row!.id), target ? { group: target } : undefined);
  return rows[0]!.id;
}
