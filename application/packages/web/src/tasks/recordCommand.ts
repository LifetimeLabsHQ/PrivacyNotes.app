import Dexie, { type Transaction } from 'dexie';
import { db, type LocalNote } from '../db';
import { sameContent } from '../editStamp';
import { nextStamp } from '../notesRepo/writeCore';
import { NOTE_MAX_STORED_BYTES, storedNoteBytes } from '../sync/types';
import { encodeStandalone, readStandalone, type TaskBody, type TaskGroupBody } from './standaloneFormat';
import { projectRecord } from './standaloneProjection';
import { carryAlertId } from './standaloneSchedule';
import { TaskError } from './taskError';

export function changedRecord(
  current: LocalNote,
  value: TaskBody | TaskGroupBody,
  patch: Partial<Pick<LocalNote, 'title' | 'folderId' | 'tags' | 'archived' | 'starred' | 'pinProtected' | 'locked' | 'trashed' | 'deleted'>> = {},
  system = false,
): LocalNote {
  const updatedAt = nextStamp(current.updatedAt);
  const row = { ...current, ...patch, dirty: 1, updatedAt, editedAt: system ? current.editedAt ?? current.updatedAt : updatedAt };
  const body = encodeStandalone(row, value);
  const next = { ...row, body };
  if (sameContent(current, next)) next.editedAt = current.editedAt ?? current.updatedAt;
  carryAlertId(next, current);
  return next;
}

export async function writeRecord(row: LocalNote, create = false, tx: Transaction | null = Dexie.currentTransaction) {
  const decoded = readStandalone(row);
  if (!tx) throw new Error('Missing task transaction');
  if (decoded.kind !== 'task' && decoded.kind !== 'group') throw new TypeError('Invalid structured row');
  row = projectRecord(row);
  if (create) carryAlertId(row);
  if (storedNoteBytes(row) > NOTE_MAX_STORED_BYTES) throw new TaskError('quota', 'size');
  const notes = tx.table<LocalNote, string>(db.notes.name);
  await (create ? notes.add(row) : notes.put(row));
  return row;
}
