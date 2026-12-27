import type { LocalNote } from '../db';
import { encodeStandalone, readStandalone } from './standaloneFormat';

type Snapshot = Pick<LocalNote, 'title' | 'body' | 'tags'> & { type?: LocalNote['type'] };

// Restoring a label never turns back a completed occurrence.
export function restoredContent(row: LocalNote, version: Snapshot) {
  const current = readStandalone(row);
  const old = readStandalone({ ...version, id: row.id });
  if (current.kind === 'group' && old.kind === 'group') {
    return { value: current.value, patch: { title: version.title } };
  }
  if (current.kind !== 'task' || old.kind !== 'task') throw new Error('Incompatible task version');
  const labels = new Map(old.value.steps?.map(s => [s.id, s.title]));
  if (labels.size !== (current.value.steps?.length ?? 0) || current.value.steps?.some(s => !labels.has(s.id))) {
    throw new Error('Task steps changed');
  }
  return {
    patch: { title: version.title, tags: version.tags },
    value: {
      ...current.value, priority: old.value.priority, notes: old.value.notes,
      steps: current.value.steps?.map(s => ({ ...s, title: labels.get(s.id)! })),
    },
  };
}

export function previewContent(row: LocalNote, version: Snapshot & { noteId: string }) {
  if (row.id !== version.noteId || row.type !== version.type || !Array.isArray(version.tags) ||
    version.tags.some(tag => typeof tag !== 'string')) return;
  const restored = restoredContent(row, version);
  const next = { ...row, ...restored.patch };
  return { ...next, body: encodeStandalone(next, restored.value) };
}
