/**
 * Answers to a row this device cannot open (list: `unopenedRows.ts`). Resend: the
 * copy goes up through the normal push, guarded on the row's nonce, so a newer
 * good copy is never overwritten. Delete: a sealed tombstone (`tombstoneSeal.ts`).
 */
import { db, type LocalNote } from './db';
import { nextStamp } from './notesRepo';
import { forgetUnopenedRows, listUnopenedRows, type UnopenedRow } from './unopenedRows';

export type UnopenedNote = UnopenedRow & {
  /** This device's copy, or null when it holds none (or only a delete). */
  local: LocalNote | null;
};

/** The rows the list shows, the ones with a copy here first, and how many
 *  rows there are in all: a session can insert up to the note limit, so only
 *  the first `limit` rows read their local copy. */
export async function listUnopenedNotes(limit: number): Promise<{ total: number; rows: UnopenedNote[] }> {
  const list = await listUnopenedRows();
  if (list.length === 0) return { total: 0, rows: [] };
  const shown = [...list]
    .sort((a, b) => Number(b.hasLocalCopy) - Number(a.hasLocalCopy) || a.seenAt.localeCompare(b.seenAt))
    .slice(0, limit);
  const locals = await db.notes.bulkGet(shown.map((r) => r.id));
  return {
    total: list.length,
    rows: shown.map((r, i) => {
      const local = locals[i];
      return { ...r, local: local && local.deleted !== 1 ? local : null };
    }),
  };
}

/**
 * The notes on the list whose copy here a sign-out that wipes the notes
 * would delete, beyond the unsent ones `countUnsyncedNotes` already counts.
 * Index reads only, so no sealed value is opened.
 */
export async function countUnopenedCopiesHere(): Promise<number> {
  const ids = (await listUnopenedRows()).map((r) => r.id);
  if (ids.length === 0) return 0;
  const held = await db.notes.where('id').anyOf(ids).primaryKeys();
  const gone = new Set(await db.notes.where('deleted').equals(1).primaryKeys());
  const unsent = new Set(await db.notes.where('dirty').anyOf(1, 2).primaryKeys());
  return held.filter((id) => !gone.has(id) && !unsent.has(id)).length;
}

/**
 * Send this device's copy again, guarded on the nonce that did not open.
 * Answers false when the row is no longer on the list or this device holds
 * no copy. The caller starts a sync pass.
 */
export async function resendUnopenedNote(id: string): Promise<boolean> {
  return db.transaction('rw', db.notes, db.kv, async () => {
    const row = (await listUnopenedRows()).find((r) => r.id === id);
    const local = await db.notes.get(id);
    if (!row || !local || local.deleted === 1) return false;
    // The push guards its update on `syncedNonce`: naming the row that did
    // not open makes the write land over that row and over nothing newer.
    // A new stamp, so the copy that goes back is the row's newest
    // generation on every device, never one a peer skips as older.
    await db.notes.update(id, { syncedNonce: row.nonce, updatedAt: nextStamp(local.updatedAt), dirty: 1 });
    await forgetUnopenedRows([id]);
    return true;
  });
}

/**
 * Delete the note on every device with a sealed tombstone. Answers false when
 * the row is no longer on the list. The caller starts a sync pass.
 */
export async function deleteUnopenedNote(id: string): Promise<boolean> {
  const done = await db.transaction('rw', db.notes, db.kv, async () => {
    if (!(await listUnopenedRows()).some((r) => r.id === id)) return false;
    const local = await db.notes.get(id);
    if (local) {
      await db.notes.update(id, { deleted: 1, dirty: 1, updatedAt: nextStamp(local.updatedAt) });
    } else {
      const now = new Date().toISOString();
      await db.notes.add({
        id, title: '', body: '', tags: [], createdAt: now, updatedAt: now,
        dirty: 1, deleted: 1, trashed: 0, starred: 0, locked: 0, pinProtected: 0, type: 'note', folderId: null,
      });
    }
    await forgetUnopenedRows([id]);
    return true;
  });
  // The parsed-doc cache, as permanentlyDelete drops it.
  if (done) await db.editorDocCache.delete(id).catch(() => { /* best-effort */ });
  return done;
}
