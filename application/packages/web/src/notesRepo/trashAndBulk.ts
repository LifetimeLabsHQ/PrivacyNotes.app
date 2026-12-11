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

/**
 * Permanently delete one trashed note: a `deleted=1` tombstone the next sync
 * sends to the server. Final on every device, so the row is re-read inside the
 * write: one a pull restored, or already deleted, is left alone. Returns the row
 * tombstoned (the only body the blob GC may take), or null when nothing was written.
 */
export async function permanentlyDelete(id: string): Promise<{ id: string; body: string } | null> {
  const deleted = await db.transaction('rw', db.notes, db.kv, async () => {
    const current = await db.notes.get(id);
    if (!current || current.trashed !== 1 || current.deleted === 1) return null;
    const tokens = healthDeleteTokensOf(current);
    if (tokens.length > 0) {
      await rememberDeletedHealthSyncIds(tokens);
    }
    if ((isDemoMode() || isLocalTruthOnly()) && current.syncedNonce == null) {
      await db.notes.delete(id);
    } else {
      await db.notes.update(id, { deleted: 1, updatedAt: nextStamp(current.updatedAt), dirty: 1 });
    }
    return { id, body: current.body };
  });
  // Stale cache rows are harmless (exact body match), but a big note's row
  // takes ~3x its body on disk.
  if (deleted) await db.editorDocCache.delete(id).catch(() => { /* best-effort */ });
  return deleted;
}

/** Hard-delete every trashed note, for the "Empty trash" button.
 *  One Dexie transaction reads the trash and writes the tombstones, so a
 *  force-close cannot leave the trash half-emptied and no write lands between
 *  the read and the tombstones: a note a pull restored is not in the set.
 *  Returns the rows it tombstoned, the only ones the blob GC may take. */
export async function emptyTrash(): Promise<Array<{ id: string; body: string }>> {
  const emptied = await db.transaction('rw', db.notes, db.kv, async () => {
    const trashed = await db.notes
      .where('trashed')
      .equals(1)
      .and((n) => n.deleted === 0)
      .toArray();
    const localTruth = isDemoMode() || isLocalTruthOnly();
    const healthTokens: string[] = [];
    for (const n of trashed) {
      healthTokens.push(...healthDeleteTokensOf(n));
      if (localTruth && n.syncedNonce == null) {
        await db.notes.delete(n.id);
      } else {
        await db.notes.update(n.id, { deleted: 1, updatedAt: nextStamp(n.updatedAt), dirty: 1 });
      }
    }
    if (healthTokens.length > 0) await rememberDeletedHealthSyncIds(healthTokens);
    return trashed.map((n) => ({ id: n.id, body: n.body }));
  });
  // Same parsed-doc cache cleanup as permanentlyDelete; outside the
  // transaction on purpose - cache rows are disposable, note tombstones are not.
  await db.editorDocCache.bulkDelete(emptied.map((n) => n.id)).catch(() => { /* best-effort */ });
  return emptied;
}

/**
 * Pro: move several notes into a folder in one transaction (folder deletion,
 * the Move dialog, a drop on a sidebar folder). A note already in the folder
 * is skipped, so such a move writes and syncs nothing. Returns the number of
 * notes modified.
 */
export async function bulkMoveToFolder(ids: string[], folderId: string | null): Promise<number> {
  if (ids.length === 0) return 0;
  let count = 0;
  await db.transaction('rw', db.notes, async () => {
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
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

export async function bulkRestore(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  let count = 0;
  await db.transaction('rw', db.notes, async () => {
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
      await db.notes.update(id, { trashed: 0, updatedAt: nextStamp(note.updatedAt), editedAt: note.editedAt ?? note.updatedAt, dirty: 1 });
      count++;
    }
  });
  return count;
}

/** permanentlyDelete for a selection, in one transaction, with the same
 *  re-read: rows not in the trash are left alone. Returns the rows it
 *  tombstoned, the only ones the blob GC may take. */
export async function bulkPermanentlyDelete(ids: string[]): Promise<Array<{ id: string; body: string }>> {
  if (ids.length === 0) return [];
  const deleted = await db.transaction('rw', db.notes, db.kv, async () => {
    const out: Array<{ id: string; body: string }> = [];
    const healthTokens: string[] = [];
    const localTruth = isDemoMode() || isLocalTruthOnly();
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note || note.trashed !== 1 || note.deleted === 1) continue;
      healthTokens.push(...healthDeleteTokensOf(note));
      if (localTruth && note.syncedNonce == null) {
        await db.notes.delete(id);
      } else {
        await db.notes.update(id, { deleted: 1, updatedAt: nextStamp(note.updatedAt), dirty: 1 });
      }
      out.push({ id, body: note.body });
    }
    if (healthTokens.length > 0) await rememberDeletedHealthSyncIds(healthTokens);
    return out;
  });
  await db.editorDocCache.bulkDelete(deleted.map((n) => n.id)).catch(() => { /* best-effort */ });
  return deleted;
}

/**
 * Set the read-only flag on every id. The caller decides the target: the
 * menus turn a selection off only when every item in it is already on,
 * which is the same rule the pin toggle follows.
 */
export async function bulkSetLocked(ids: string[], locked: boolean): Promise<number> {
  if (ids.length === 0) return 0;
  const value: 0 | 1 = locked ? 1 : 0;
  let count = 0;
  await db.transaction('rw', db.notes, async () => {
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
      await db.notes.update(id, { locked: value, updatedAt: nextStamp(note.updatedAt), editedAt: note.editedAt ?? note.updatedAt, dirty: 1 });
      count++;
    }
  });
  return count;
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
export async function bulkSetStarred(ids: string[], starred: boolean): Promise<number> {
  return bulkSetFlag(ids, 'starred', starred);
}

/** Archive or unarchive several notes in one transaction. The pins stay. */
export async function bulkSetArchived(ids: string[], archived: boolean): Promise<number> {
  return bulkSetFlag(ids, 'archived', archived);
}

async function bulkSetFlag(ids: string[], field: 'starred' | 'archived', on: boolean): Promise<number> {
  if (ids.length === 0) return 0;
  const value: 0 | 1 = on ? 1 : 0;
  let count = 0;
  await db.transaction('rw', db.notes, async () => {
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
      const patch: Partial<LocalNote> = field === 'starred' ? { starred: value } : { archived: value, archivedUnknown: undefined };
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
