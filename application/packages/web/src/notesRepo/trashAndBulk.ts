import { isStandaloneType } from '../tasks/standaloneType';
import { db, requestPersistence, type LocalNote } from '../db';
import { isDemoMode } from '../demo';
import { isLocalTruthOnly } from '../localOnly';
import { duplicateNote, markCopiesPinProtected, nextStamp, touchNote } from './writeCore';
import { healthDeleteTokensOf, rememberDeletedHealthSyncIds } from './healthSync';

/**
 * Move a note to the trash. Does NOT delete it on the server - the note
 * is just flagged `trashed=1` and the flag is synced across devices.
 */
export async function trashNote(id: string): Promise<void> {
  await touchNote(id, { trashed: 1 });
}

/**
 * Trash a draft the person left empty, deciding "empty" on the row inside the
 * write's own transaction: the editor's flush on New or Close queues first and
 * is seen, where a read ahead could trash a draft whose typing then lands in
 * the trashed row. Returns true when trashed.
 */
export async function trashIfEmpty(id: string, isEmpty: (n: LocalNote) => boolean): Promise<boolean> {
  return db.transaction('rw', db.notes, async () => {
    const current = await db.notes.get(id);
    if (!current || current.trashed === 1 || current.deleted === 1 || !isEmpty(current)) return false;
    await db.notes.update(id, {
      trashed: 1,
      updatedAt: nextStamp(current.updatedAt),
      editedAt: current.editedAt ?? current.updatedAt,
      dirty: 1,
    });
    return true;
  });
}

/** Restore a trashed note. */
export async function restoreNote(id: string): Promise<void> {
  await touchNote(id, { trashed: 0 });
}

type DeletedNote = { id: string; body: string; type?: LocalNote['type']; title?: string };

function deleteOrTombstone(note: LocalNote, localTruth: boolean) {
  return localTruth && note.syncedNonce == null
    ? db.notes.delete(note.id)
    : db.notes.update(note.id, { deleted: 1, updatedAt: nextStamp(note.updatedAt), dirty: 1 });
}

function deletedNote({ id, body, type, title }: LocalNote): DeletedNote {
  return { id, body, type, title };
}

/**
 * Permanently delete one trashed note: a `deleted=1` tombstone the next sync
 * sends to the server. Final on every device, so the row is re-read inside the
 * write: one a pull restored, or already deleted, is left alone. Returns the row
 * tombstoned (the only body the blob GC may take), or null when nothing was written.
 */
export async function permanentlyDelete(id: string): Promise<DeletedNote | null> {
  const deleted = await db.transaction('rw', db.notes, db.kv, async () => {
    const current = await db.notes.get(id);
    if (!current || current.trashed !== 1 || current.deleted === 1) return null;
    const tokens = healthDeleteTokensOf(current);
    if (tokens.length > 0) {
      await rememberDeletedHealthSyncIds(tokens);
    }
    await deleteOrTombstone(current, isDemoMode() || isLocalTruthOnly());
    return deletedNote(current);
  });
  // Stale cache rows are harmless (exact body match), but a big note's row
  // takes ~3x its body on disk.
  if (deleted) await db.editorDocCache.delete(id).catch(() => { /* best-effort */ });
  return deleted;
}

function trashRows() {
  return db.notes.where('trashed').equals(1).and((n) => n.deleted === 0).toArray();
}

export async function trashSelection() {
  return (await trashRows()).map(({ id, updatedAt, type, trashed }) => ({ id, updatedAt, type, trashed }));
}

/** A restore, another edit or a new arrival during confirmation stays
 *  out of the tombstones and the rows handed to blob cleanup. */
export function emptyTrash(confirmed?: ReadonlyMap<string, string>): Promise<DeletedNote[]> {
  return purgeTrash({ confirmed });
}

/**
 * Pro: move several notes into a folder in one transaction (folder deletion,
 * the Move dialog, a drop on a sidebar folder). A note already in the folder
 * is skipped, so such a move writes and syncs nothing. Returns the number of
 * notes modified.
 */
export async function bulkMoveToFolder(
  source: string[] | { removedFolders: ReadonlySet<string> },
  folderId: string | null,
): Promise<number> {
  if (Array.isArray(source) && !source.length) return 0;
  let count = 0;
  await db.transaction('rw', db.notes, async () => {
    // A sync can move a live or trashed note in either direction while the dialog is open.
    const ids = Array.isArray(source) ? source : await db.notes.where('folderId').anyOf([...source.removedFolders]).primaryKeys();
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
      if (!Array.isArray(source) && (note.deleted === 1 || !note.folderId || !source.removedFolders.has(note.folderId))) continue;
      if (isStandaloneType(note.type)) throw new Error('Use the task filing command');
      if ((note.folderId ?? null) === folderId) continue;
      await db.notes.update(id, { folderId, updatedAt: nextStamp(note.updatedAt), editedAt: note.editedAt ?? note.updatedAt, dirty: 1 });
      count++;
    }
  });
  return count;
}

/**
 * Bulk variants for the multi-select toolbar. Each runs inside a single
 * Dexie transaction so the UI sees one consistent post-state (and sync
 * pushes one batch of dirty rows rather than N sequential updates).
 */
export async function bulkTrash(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  let count = 0;
  await db.transaction('rw', db.notes, async () => {
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
      // A read-only note stays out of the trash. The callers filter first,
      // because only they can say how many items were skipped, but the
      // check belongs to the write rather than to one route into it.
      if (note.locked === 1) continue;
      await db.notes.update(id, { trashed: 1, updatedAt: nextStamp(note.updatedAt), editedAt: note.editedAt ?? note.updatedAt, dirty: 1 });
      count++;
    }
  });
  return count;
}

export function bulkRestore(ids: string[]): Promise<number> {
  return bulkSetFlag(ids, { trashed: 0 });
}

/** permanentlyDelete for a selection, in one transaction, with the same
 *  re-read: rows not in the trash are left alone. Returns the rows it
 *  tombstoned, the only ones the blob GC may take. */
export function bulkPermanentlyDelete(ids: string[]): Promise<DeletedNote[]> {
  return purgeTrash({ ids });
}

async function purgeTrash(selection: { ids: string[] } | { confirmed: ReadonlyMap<string, string> | undefined }): Promise<DeletedNote[]> {
  if ('ids' in selection && selection.ids.length === 0) return [];
  const deleted = await db.transaction('rw', db.notes, db.kv, async () => {
    const rows = 'ids' in selection ? selection.ids
      : (await trashRows()).filter((n) => !selection.confirmed || selection.confirmed.get(n.id) === n.updatedAt);
    const out: DeletedNote[] = [];
    const healthTokens: string[] = [];
    const localTruth = isDemoMode() || isLocalTruthOnly();
    for (const row of rows) {
      const note = typeof row === 'string' ? await db.notes.get(row) : row;
      if (!note || note.trashed !== 1 || note.deleted === 1) continue;
      healthTokens.push(...healthDeleteTokensOf(note));
      await deleteOrTombstone(note, localTruth);
      out.push(deletedNote(note));
    }
    if (healthTokens.length > 0) await rememberDeletedHealthSyncIds(healthTokens);
    return out;
  });
  // Disposable cache rows must not abort the transaction that saves tombstones.
  await db.editorDocCache.bulkDelete(deleted.map((n) => n.id)).catch(() => { /* best-effort */ });
  return deleted;
}

/**
 * Set the read-only flag on every id. The caller decides the target: the
 * menus turn a selection off only when every item in it is already on,
 * which is the same rule the pin toggle follows.
 */
export function bulkSetLocked(ids: string[], locked: boolean): Promise<number> {
  return bulkSetFlag(ids, { locked: locked ? 1 : 0 });
}

/**
 * Set the PIN-protect flag on every id. Both directions are gated before
 * this runs: turning protection on needs a PIN to exist, and taking it
 * off needs the PIN entered, the same bar a single note asks for.
 */
export async function bulkSetPinProtected(ids: string[], pinProtected: boolean): Promise<number> {
  if (ids.length === 0) return 0;
  const value: 0 | 1 = pinProtected ? 1 : 0;
  const written: string[] = [];
  await db.transaction('rw', db.notes, db.replacedCopies, async () => {
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
      await db.notes.update(id, { pinProtected: value, updatedAt: nextStamp(note.updatedAt), editedAt: note.editedAt ?? note.updatedAt, dirty: 1 });
      written.push(id);
    }
    if (value === 1) await markCopiesPinProtected(written);
  });
  return written.length;
}

/** Duplicate every id through the single-note path, so a copy made from a
 *  selection is the same copy the per-note action makes. */
export async function bulkDuplicate(ids: string[]): Promise<number> {
  let count = 0;
  for (const id of ids) {
    if (await duplicateNote(id)) count++;
  }
  return count;
}

/**
 * Set starred on every id. If any id in the set is currently unstarred
 * we star them all; only when every id is already starred do we unstar.
 * Caller decides the target value - this just applies it.
 */
export function bulkSetStarred(ids: string[], starred: boolean): Promise<number> {
  return bulkSetFlag(ids, { starred: starred ? 1 : 0 });
}

/** Archive or unarchive several notes in one transaction. The pins stay. */
export function bulkSetArchived(ids: string[], archived: boolean): Promise<number> {
  return bulkSetFlag(ids, { archived: archived ? 1 : 0, archivedUnknown: undefined });
}

async function bulkSetFlag(
  ids: string[],
  patch: Partial<Pick<LocalNote, 'starred' | 'archived' | 'archivedUnknown' | 'locked' | 'trashed'>>,
): Promise<number> {
  if (ids.length === 0) return 0;
  let count = 0;
  await db.transaction('rw', db.notes, async () => {
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
      await db.notes.update(id, { ...patch, updatedAt: nextStamp(note.updatedAt), editedAt: note.editedAt ?? note.updatedAt, dirty: 1 });
      count++;
    }
  });
  return count;
}

/**
 * Rewrite the body of each note in `ids` in ONE transaction, from the row as
 * it stands inside it (`rewrite` returns null to skip), so a body a pull stored
 * meanwhile is not overwritten with a rewrite of the older one. Used by the
 * rename pass (`useNoteEditing.handleTitleBlur`); "last edited" stays.
 */
export async function bulkRewriteBody(
  ids: string[],
  rewrite: (current: LocalNote) => string | null,
): Promise<Array<{ id: string; body: string }>> {
  if (ids.length === 0) return [];
  void requestPersistence();
  return db.transaction('rw', db.notes, async () => {
    const written: Array<{ id: string; body: string }> = [];
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
      const body = rewrite(note);
      if (body === null || body === note.body) continue;
      await db.notes.update(id, {
        body,
        updatedAt: nextStamp(note.updatedAt),
        editedAt: note.editedAt ?? note.updatedAt,
        dirty: 1,
      });
      written.push({ id, body });
    }
    return written;
  });
}
