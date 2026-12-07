import { db, type LocalNote } from '../db';
import { buildSyncBase, compareStamps, fieldsEqual, fieldsOfLocal, titleChangedSinceBase } from '../noteMerge';
import { healthDeleteTokensOf, rememberDeletedHealthSyncIds } from '../notesRepo';
import { SCHEDULE_KEYS } from '../schedule';
import { isRecord } from '../isRecord';
import { hasManualTrackers } from '../trackerTypes';
import { heldTombstones, holdTombstones, noteRefusedDelete, releaseTombstoneHold } from '../massDelete';
import type { SealVerdict } from '../tombstoneSeal';
import { noteBaseOf, sentBack } from './state';
import { copyUnderNewId, KEPT_GENERATION, sentStampOf } from './types';

/** True when a local row is purely an automatically created/updated Health Sync
 *  journal entry with no manual writing, rename, tags, star, folder, schedule,
 *  location, or manual tracker edits. A server tombstone drops it cleanly
 *  instead of resurrecting a copy under a random ID. */
function isAutoHealthJournal(local: LocalNote): boolean {
  const t = local.trackers;
  if (titleChangedSinceBase(local.title, noteBaseOf(local))) return false;
  return (
    local.type === 'journal'
    && local.body.trim() === ''
    && local.tags.length === 0
    && local.starred !== 1
    && local.folderId == null
    && isRecord(t)
    && isRecord(t.healthSync)
    && !hasManualTrackers(t, true)
    && t.location === undefined
    && !SCHEDULE_KEYS.some((k) => k !== 'journalDate' && t[k] !== undefined)
  );
}

/**
 * The local row a tombstone is about to delete, kept as a new note when it
 * holds an edit that never reached the server: the server removed its content
 * at once, so this row is the last copy of that work. A fresh id, because the
 * resurrection guard drops every write to the tombstoned one; no sync record,
 * so the next push takes the first-insert path. A clean row, a row in the
 * trash, a local delete, and a pure automatic Health Sync shell go with the
 * tombstone.
 * Spec: docs/contrib/sync-protocol.md (section 3, an unsynced edit)
 */
function tombstoneCopy(local: LocalNote | undefined): LocalNote | null {
  if (!local || (local.dirty !== 1 && local.dirty !== 2) || local.deleted === 1 || local.trashed === 1) return null;
  if (isAutoHealthJournal(local)) return null;
  return copyUnderNewId(local);
}

/** A note this device holds, shown or in the Trash, that a tombstone would
 *  remove with no copy kept: the only kind judged by its seal and counted by
 *  the mass delete guard (massDelete.ts). A note in the Trash is judged too: a
 *  session with no key could replay a trashed payload over every row, then
 *  tombstone them, and every device let them go unasked (beta #203 item 2). */
function removedByTombstone(local: LocalNote | undefined): boolean {
  return local !== undefined && local.deleted !== 1 && tombstoneCopy(local) === null;
}

/** Delete tombstoned rows, keeping each unsynced edit as a new note. Call it
 *  inside a transaction on db.notes and db.kv, so no autosave lands between
 *  the read and the delete and deleted Health Sync IDs are remembered atomically. */
export async function applyTombstones(ids: string[]): Promise<void> {
  const rows = await db.notes.bulkGet(ids);
  const copies: LocalNote[] = [];
  const deletedHealthTokens: string[] = [];
  for (const r of rows) {
    if (!r) continue;
    const copy = tombstoneCopy(r);
    if (copy) copies.push(copy);
    else deletedHealthTokens.push(...healthDeleteTokensOf(r));
  }
  if (copies.length > 0) await db.notes.bulkAdd(copies);
  if (deletedHealthTokens.length > 0) await rememberDeletedHealthSyncIds(deletedHealthTokens);
  await db.notes.bulkDelete(ids);
}

/**
 * The tombstones of one pull, by their seals (tombstoneSeal.ts). Only a
 * tombstone that would remove a note this device holds, shown or in the
 * Trash, is judged (removedByTombstone). A
 * valid seal goes. A bad seal was not made with this account's key: the note
 * stays and goes back to the server under keptId, and the person is told
 * once. No seal (an app before 0130, or a session alone) meets the mass
 * delete guard: past its limit those notes wait in the hold. Answers how
 * many rows changed. Call it inside a transaction on db.notes, like
 * applyTombstones.
 * Spec: docs/contrib/sync-protocol.md (section 3, sealed deletes)
 */
export async function settleTombstones(pubkey: string, ids: string[], seals: ReadonlyMap<string, SealVerdict>, appliedOut?: string[]): Promise<number> {
  const rows = await db.notes.bulkGet(ids);
  const removable = ids.filter((_, i) => removedByTombstone(rows[i]));
  const refused = new Set(removable.filter((id) => seals.get(id) === 'bad'));
  const unsealed = removable.filter((id) => (seals.get(id) ?? 'none') === 'none');
  const held = new Set(holdTombstones(pubkey, unsealed));
  if (refused.size > 0) {
    await keepUnderKeptIds([...refused]);
    noteRefusedDelete(pubkey, refused.size);
  }
  const now = ids.filter((id) => !held.has(id) && !refused.has(id));
  if (now.length > 0) await applyTombstones(now);
  if (appliedOut) appliedOut.push(...now);
  return now.length + refused.size;
}

/**
 * The id a kept note takes: the old id with each hex digit moved up by one.
 * Every device that answers Keep for the same note computes the same id, so
 * two restores are one note, which the push merges as any other, never two.
 * Plain string work, so it runs inside the Dexie transaction.
 */
function keptId(id: string): string {
  return id.toLowerCase().replace(/[0-9a-f]/g, (d) => ((parseInt(d, 16) + 1) % 16).toString(16));
}

/** A held note restored under keptId, its base its own content. */
function keptCopy(n: LocalNote): LocalNote {
  return {
    ...copyUnderNewId(n),
    id: keptId(n.id),
    syncedNonce: KEPT_GENERATION,
    syncBase: buildSyncBase(fieldsOfLocal(n), KEPT_GENERATION),
  };
}

/**
 * "Keep my notes": each held note goes back to the server as a new note,
 * under keptId (the server refuses every write to a tombstoned id), and the
 * tombstoned id goes. Another device's restore of the same note can already
 * be here under that id: a held note with the same content then goes
 * without a second copy, and one that differs is kept beside it under a
 * fresh id. Two restores that first meet on the server are settled in the
 * push (KEPT_GENERATION): neither version is lost there either.
 */
export async function keepHeldNotes(pubkey: string): Promise<void> {
  const ids = heldTombstones(pubkey);
  if (ids.length > 0) await db.transaction('rw', db.notes, () => keepUnderKeptIds(ids));
  releaseTombstoneHold();
}

/** Put tombstoned notes back as new notes under keptId (keepHeldNotes) and
 *  remove the tombstoned ids. Call it inside a transaction on db.notes. */
async function keepUnderKeptIds(ids: string[]): Promise<void> {
  const held = (await db.notes.bulkGet(ids)).filter((n): n is LocalNote => n !== undefined && n.deleted !== 1);
  const there = await db.notes.bulkGet(held.map((n) => keptId(n.id)));
  const copies: LocalNote[] = [];
  held.forEach((n, i) => {
    const other = there[i];
    if (!other) copies.push(keptCopy(n));
    else if (other.deleted === 1 || !fieldsEqual(fieldsOfLocal(other), fieldsOfLocal(n))) copies.push(copyUnderNewId(n));
  });
  if (copies.length > 0) await db.notes.bulkAdd(copies);
  await db.notes.bulkDelete(ids);
}

/** "Delete them here too": the held tombstones go as any other does, an
 *  edit made while the question waited kept as a new note. */
export async function deleteHeldNotes(pubkey: string): Promise<void> {
  const ids = heldTombstones(pubkey);
  if (ids.length > 0) await db.transaction('rw', db.notes, db.kv, () => applyTombstones(ids));
  releaseTombstoneHold();
}

/**
 * The server holds an older generation of a note than the clean copy here,
 * and not this device's own: a rollback. Send this copy back, the way
 * "send this device's copy again" does: over that generation only, so a
 * newer write in between goes to the conflict read.
 * - The copy keeps its own stamp: a device that holds a newer generation
 *   still reads it as older and sends its own back, so the server ends at
 *   the newest one any device holds, never at whichever device came first.
 * - Its base is its own content under that generation, so a miss (a page
 *   another tab read before this device's later push) finds the same content
 *   and writes nothing, and an edit since merges field by field.
 * Decided against the row as it is now. Stamps compare in the form the
 * server holds (sentStampOf), so a stamp with no zone is not read as local
 * time.
 * Spec: docs/internal/plans/payload-row-binding.md (section 4.1, decision D1)
 */
export async function sendBackOver(rows: Array<{ id: string; nonce: string; updatedAt: string }>): Promise<void> {
  await db.transaction('rw', db.notes, async () => {
    const current = await db.notes.bulkGet(rows.map((r) => r.id));
    for (const [i, r] of rows.entries()) {
      const c = current[i];
      if (!c || c.dirty !== 0 || c.deleted === 1 || c.syncedNonce === r.nonce) continue;
      if (compareStamps(sentStampOf(c), r.updatedAt) <= 0) continue;
      await db.notes.update(r.id, {
        syncedNonce: r.nonce,
        syncBase: buildSyncBase(fieldsOfLocal(c), r.nonce, sentStampOf(c)),
        dirty: 1,
      });
      sentBack.add(r.id);
    }
  });
}
